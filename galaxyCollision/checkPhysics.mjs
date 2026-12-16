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
  `http://localhost:${server.address().port}/galaxyCollision/?dt=${process.env.DT ?? 0.08}&grid=${process.env.GRID ?? ''}#antennae`,
);
await page.waitForFunction(() => window.galaxyCollision?.ready());

// helpers inside the page: lay out galaxies' particles as main.js does, and
// step the simulation with the app's own loop paused
await page.evaluate(async () => {
  const G = await import('./galaxies.js');
  const app = window.galaxyCollision;
  app.params.paused = true;
  // The test scenes have their own particle layouts.
  app.sim.starRanges = undefined;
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
        Math.abs(ratio - 1) < (d < 4 ? 0.08 : 0.02),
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
    Math.abs(dz) < 0.3,
    `disk thickness changes ${(100 * dz).toFixed(0)}% over 1 Gyr`,
  );
  expect(
    Math.abs(dr) < 0.1,
    `median old disk star radius changes ${(100 * dr).toFixed(0)}%`,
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
      const {layouts, starts, colors: initial} = await load(gals, 500000);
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
            if (initial[i] >>> 24 !== G.KIND.cloud) continue;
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

// 6. A batch should create exactly the same clusters as single steps.
if (want(6)) {
  const result = await page.evaluate(async () => {
    const {sim, device} = window.galaxyCollision;
    const {G, load, dt} = window.check;
    const run = async (steps) => {
      const {colors} = await load([G.makeGalaxy({})], 100000);
      for (let i = 0; i < 16; i += steps) {
        const encoder = device.createCommandEncoder();
        sim.step(encoder, {steps, dt, time: i * dt});
        device.queue.submit([encoder.finish()]);
      }
      const pos = await sim.read();
      const after = await sim.read('colors');
      const births = [];
      colors.forEach((c, i) => {
        if (
          c >>> 24 === G.KIND.unbornYoung &&
          after[i] >>> 24 === G.KIND.young
        ) {
          if ((c & 0xffffff) !== (after[i] & 0xffffff))
            throw new Error('Birth changed stellar luminosity or metallicity');
          births.push([i, ...pos.slice(i * 4, i * 4 + 4)]);
        }
      });
      return births;
    };
    const single = await run(1);
    const batch = await run(16);
    return {
      count: single.length,
      times: new Set(single.map((b) => b[4])).size,
      same:
        single.length === batch.length &&
        single.every((b, i) =>
          b.every((x, j) => Math.abs(x - batch[i][j]) < 1e-5),
        ),
    };
  });
  expect(
    result.times > 1 && result.same,
    `same ${result.count} young stars at ${result.times} birth times in single and batched steps`,
  );
}

// 7. Two sheets on the same sightline. Compare the real rendered pixel
// with analytic attenuation through neither, one, or both sheets.
if (want(7)) {
  const results = await page.evaluate(async () => {
    const {device} = window.galaxyCollision;
    const {makeRenderer} = await import('./render.js');
    const {KIND} = await import('./galaxies.js');
    const size = 65;
    const target = device.createTexture({
      size: [size, size],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const renderer = makeRenderer(
      device,
      {getCurrentTexture: () => target},
      target.format,
    );
    renderer.resize(size, size);
    const storage = (data) => {
      const buffer = device.createBuffer({
        size: data.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };
    // Center of a radius 0.05 cloud has tau = 3000 M / (pi r²).
    const mass = (Math.PI * 0.05 ** 2) / 3000;
    const pos = new Float32Array([0, 0, -2, 0, 0, 0, 2, 0, 0, 0, 0, 1]);
    const sim = {
      count: 3,
      clouds: [[0, 2]],
      pos: storage(pos),
      colors: storage(
        new Uint32Array([KIND.cloud << 24, KIND.cloud << 24, 0xffffffff]),
      ),
      acc: storage(
        new Float32Array([
          0,
          0,
          0,
          mass * 0.5,
          0,
          0,
          0,
          mass * 1.5,
          0,
          0,
          0,
          0,
        ]),
      ),
    };
    const pixels = device.createBuffer({
      size: 256,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const {populationTable, AGES, MAX_AGE, metalByte} = await import(
      './populations.js'
    );
    const {MYR_PER_TIME} = await import('./galaxies.js');
    const spectra = populationTable();
    const out = [];
    for (const [z, tau, dust = true, ageBin, row, dex, energy = 0] of [
      [-3, 0],
      [-2, 0.25],
      // Across both pair transitions the full foreground sheet remains.
      [-0.6, 0.5],
      [-0.54, 0.5],
      [0, 0.5],
      [0.54, 0.5],
      [0.6, 0.5],
      [2, 1.25],
      [3, 2],
      [3, 0, false],
      // The central ray is unchanged by the odd cloud texture.
      [3, 2, true, undefined, undefined, 0],
      [3, 2 * 10 ** -0.3, true, undefined, undefined, -0.3],
      [3, 0.2, true, undefined, undefined, 0, 0.03],
      [0, 0.5, true, 0, 10],
      [2, 1.25, true, 116, 0],
      [-3, 0, true, 237, 12],
    ]) {
      const structured = dex !== undefined;
      const cloud = (KIND.cloud << 24) | (metalByte(dex ?? 0) << 16);
      device.queue.writeBuffer(sim.colors, 0, new Uint32Array([cloud, cloud]));
      pos[3] = pos[7] = energy;
      const synthesis = ageBin !== undefined;
      let source = [1, 1, 1];
      let brightness = 0.16;
      if (synthesis) {
        const start = 4 * (row * AGES + ageBin);
        source = Array.from(spectra.slice(start, start + 3));
        // Normalize green for the same exposure across ages.
        brightness /= source[1] * (0.2 / (0.8 * 0.85));
        source = source.map((v) => v / source[1]);
        pos[11] = -(MAX_AGE ** (ageBin / (AGES - 1))) / MYR_PER_TIME;
        const packed =
          (KIND.young << 24) | (metalByte(-1.2 + row / 8) << 16) | 4096;
        device.queue.writeBuffer(sim.colors, 8, new Uint32Array([packed]));
      }
      pos[10] = z;
      device.queue.writeBuffer(sim.pos, 0, pos);
      const encoder = device.createCommandEncoder();
      // Narrow field, center ray, cancel distance falloff. No adaptive
      // exposure readback, so the renderer keeps its initial white of 4.
      renderer.draw(encoder, sim, {
        viewProj: [4096, 0, 0, 0, 0, 4096, 0, 0, 0, 0, 0, 1, 0, 0, 0, 10],
        brightness,
        synthesis,
        refDist: 10 + z,
        time: 0,
        photographic: false,
        exposure: 1,
        soft: 0.01,
        saturation: 1,
        bloom: 0,
        starlight: 0,
        structured,
        dust,
      });
      encoder.copyTextureToBuffer(
        {texture: target, origin: [32, 32]},
        {buffer: pixels},
        [1, 1],
      );
      device.queue.submit([encoder.finish()]);
      await pixels.mapAsync(GPUMapMode.READ);
      const actual = Array.from(new Uint8Array(pixels.getMappedRange(), 0, 3));
      pixels.unmap();
      const rgb = [0.75, 1, 1.3].map((k, i) => source[i] * Math.exp(-k * tau));
      const y = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
      const expected = rgb.map((c) =>
        Math.round(
          255 * (((c / y) * Math.asinh(y)) / Math.asinh(100)) ** (1 / 2.2),
        ),
      );
      out.push({z, tau, actual, expected, synthesis});
    }
    for (const b of [target, pixels, sim.pos, sim.colors, sim.acc]) b.destroy();
    return out;
  });
  for (const {z, tau, actual, expected, synthesis} of results) {
    expect(
      actual.every((v, i) => Math.abs(v - expected[i]) <= 2),
      `${synthesis ? 'population + ' : ''}dust z=${z}, tau=${tau}: RGB ${actual} (expected ${expected})`,
    );
  }
}

// 8. Strict energy checks belong to a collisionless system. A live disk
// radiates and forms stars, so report its energy change separately.
if (want(8)) {
  for (const mode of ['elliptical', 'disk', 'merger']) {
    const r = await page.evaluate(async (mode) => {
      const {load, advance, G} = window.check;
      const {sim} = window.galaxyCollision;
      const {driftSince} = await import('./diagnostics.js');
      const gals = [
        G.makeGalaxy({type: mode === 'elliptical' ? 'elliptical' : 'spiral'}),
      ];
      if (mode === 'merger') {
        const {presets} = await import('./presets.js');
        const p = presets.antennae;
        gals.push(G.makeGalaxy({mass: p.massB}));
        G.encounter(...gals, p.pericenter, 16, p);
      }
      await load(gals, 200000);
      const start = await sim.diagnostics();
      let hot = 0;
      for (let i = 0; i < 6; i++) {
        await advance(50);
        const snap = await sim.diagnostics();
        hot = Math.max(hot, snap.hotMass / Math.max(snap.gasMass, 1e-12));
      }
      const end = await sim.diagnostics();
      return {
        ...driftSince(start, end),
        hot,
        gas: end.gasMass / Math.max(start.gasMass, 1e-12),
      };
    }, mode);
    console.log(
      mode,
      JSON.stringify(r, (_, x) =>
        typeof x === 'number' ? +x.toPrecision(4) : x,
      ),
    );
    expect(
      Math.abs(r.mass) < 1e-6 && r.momentum < 0.005 && r.angularMomentum < 0.01,
      mode + ' mass, linear and angular momentum over 300 Myr',
    );
    if (mode === 'elliptical') {
      const limit = await page.evaluate(() =>
        window.galaxyCollision.sim.grid === 128 ? 0.015 : 0.005,
      );
      expect(
        r.outside === 0 && Math.abs(r.energy) < limit,
        `isolated collisionless energy drift below ${100 * limit}%`,
      );
    }
  }
}

// 9. Symmetric clouds isolate pressure, converging flows, cooling and the
// finite lifetime of the stellar heat source. Tiny masses suppress gravity.
if (want(9)) {
  const r = await page.evaluate(async () => {
    const {sim, device} = window.galaxyCollision;
    const {G} = window.check;
    const pair = async (u, speed, age = null) => {
      const x = 16 / sim.grid;
      const pos = new Float32Array([
        -x,
        0,
        0,
        u,
        x,
        0,
        0,
        u,
        0,
        0,
        0,
        -(age ?? 0) / G.MYR_PER_TIME,
      ]);
      sim.setParticles(
        pos,
        new Float32Array([speed, 0, 0, 0, -speed, 0, 0, 0, 0, 0, 0, 0]),
        new Uint32Array([
          G.KIND.cloud << 24,
          G.KIND.cloud << 24,
          G.KIND.spent << 24,
        ]),
        new Float32Array([1e-8, 1e-8, age === null ? 0 : 1e-8]),
        [],
      );
      const encoder = device.createCommandEncoder();
      sim.step(encoder, {dt: 0.16, time: 0, steps: 1});
      device.queue.submit([encoder.finish()]);
      const v = await sim.read('vel');
      const p = await sim.read();
      return {v: v[4], net: Math.abs(v[4] + v[0]), u: p[7]};
    };
    return {
      hot: await pair(0.01, 0),
      cold: await pair(0.00018, 0),
      inward: await pair(0.00018, 0.2),
      outward: await pair(0.00018, -0.2),
      young: await pair(0.00018, 0, 10),
      old: await pair(0.00018, 0, 50),
    };
  });
  console.log('cloud pairs', JSON.stringify(r));
  expect(
    r.hot.v > r.cold.v && r.hot.net < 1e-6,
    'hot gas expands with equal and opposite impulses',
  );
  expect(r.hot.u < 0.01 && r.hot.u > r.cold.u, 'hot gas cools over time');
  expect(
    r.inward.u > 2 * r.outward.u,
    'converging streams heat more than separating streams',
  );
  expect(
    r.young.u > r.old.u && Math.abs(r.old.u - r.cold.u) < 1e-7,
    'only a young cluster heats its neighbors',
  );
}

// 10. One unresolved star at the center of a dark sky. Orthographic
// projection clips all sky directions (w=0) for a repeatable pixel test.
if (want(10)) {
  const r = await page.evaluate(async () => {
    const {device} = window.galaxyCollision;
    const {makeRenderer} = await import('./render.js');
    const buffer = (data) => {
      const b = device.createBuffer({
        size: data.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(b, 0, data);
      return b;
    };
    const sheetSize = 16384;
    const sim = {
      count: 1,
      clouds: [],
      associations: buffer(new Uint32Array([1, 8 * 4096])),
      vel: buffer(new Float32Array(sheetSize * 4)),
      pos: buffer(
        Float32Array.from({length: sheetSize * 4}, (_, i) =>
          Number(i % 4 === 3),
        ),
      ),
      acc: buffer(new Float32Array(4)),
      colors: buffer(new Uint32Array(sheetSize).fill(0xffffffff)),
    };
    const target = device.createTexture({
      size: [129, 129],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const renderer = makeRenderer(
      device,
      {getCurrentTexture: () => target},
      target.format,
    );
    renderer.resize(129, 129);
    const line = device.createBuffer({
      size: 512,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    async function render(
      starlight,
      bloom,
      brightness = 1,
      time = 0,
      pan = 0,
      thermal = false,
    ) {
      const enc = device.createCommandEncoder();
      renderer.draw(enc, sim, {
        viewProj: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, pan, 0, 0, 1],
        brightness,
        refDist: 1,
        time,
        thermal,
        structured: !!sim.associationCount,
        photographic: !thermal,
        synthesis: false,
        soft: 0.006,
        exposure: 1,
        saturation: 1,
        starlight,
        bloom,
        dust: false,
      });
      enc.copyTextureToBuffer(
        {texture: target, origin: [64, 64]},
        {buffer: line},
        [64, 1],
      );
      device.queue.submit([enc.finish()]);
      await line.mapAsync(GPUMapMode.READ);
      // Positive half-floats have the same ordering as their unsigned bits.
      const bits = new Uint16Array(line.getMappedRange());
      const row = [bits[0], bits[4 * 6], bits[4 * 24], bits[4 * 8]];
      line.unmap();
      return row;
    }
    const result = {
      point: await render(0, 0),
      field: await render(1, 0),
      wings: await render(0, 1),
      hdr: await render(0, 0, 200),
    };
    // Same total luminosity, now sampled by 64 coincident tracers.
    sim.count = 64;
    result.dense = await render(1, 0, 1 / sim.count);
    // A slightly fading group travels eight pixels. Only a correctly
    // reprojected sample can contribute the brighter previous center.
    const dx = 16 / 129;
    const frame = async (time, x, lum, vx, pan = 0) => {
      const write = (b, values) =>
        device.queue.writeBuffer(
          b,
          0,
          Float32Array.from({length: sim.count * 4}, (_, i) => values[i % 4]),
        );
      write(sim.pos, [x, 0, 0, lum]);
      write(sim.vel, [vx, 0, 0, 0]);
      return render(1, 0, 1 / sim.count, time, pan);
    };
    await frame(1, dx, 1, 0);
    result.moving = await frame(1.16, 0, 0.85, -dx / 0.16);
    result.paused = await frame(1.16, 0, 0.85, 0);
    await frame(2, 0, 1, 0, dx);
    result.panning = await frame(2.16, 0, 0.85, 0);
    result.jump = await frame(4, 0, 0.85, 0);
    // Uniform sheet of randomly placed unresolved stars. Measure contrast
    // away from the edges with no dust, history, bloom or compact sources.
    let seed = 12345;
    const sheet = Float32Array.from({length: sheetSize * 4}, (_, i) => {
      if (i % 4 >= 2) return i % 4 === 3 ? 1 : 0;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 2 ** 31 - 1;
    });
    sim.count = sheetSize;
    device.queue.writeBuffer(sim.pos, 0, sheet);
    await render(1, 0, 0.05);
    const patch = device.createBuffer({
      size: 64 * 512,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer(
      {texture: target, origin: [32, 32]},
      {buffer: patch, bytesPerRow: 512},
      [64, 64],
    );
    device.queue.submit([enc.finish()]);
    await patch.mapAsync(GPUMapMode.READ);
    const data = new DataView(patch.getMappedRange());
    let sum = 0,
      sum2 = 0;
    for (let i = 0; i < data.byteLength; i += 8) {
      const red = data.getFloat16(i, true);
      sum += red;
      sum2 += red * red;
    }
    result.rms = Math.sqrt((4096 * sum2) / (sum * sum) - 1);
    result.mean = sum / 4096;
    patch.unmap();
    patch.destroy();
    sim.count = 64;
    // Isolate the nebular pass. The second tracer lights the group only
    // between birth and the death of the ionizing population.
    const {KIND, MYR_PER_TIME} = await import('./galaxies.js');
    sim.starRanges = [];
    sim.associationCount = 1;
    device.queue.writeBuffer(sim.pos, 16, new Float32Array(4));
    device.queue.writeBuffer(
      sim.colors,
      4,
      new Uint32Array([KIND.unbornYoung << 24]),
    );
    const waiting = await render(0, 0, 0.05);
    device.queue.writeBuffer(
      sim.colors,
      4,
      new Uint32Array([KIND.young << 24]),
    );
    const active = await render(0, 0, 0.05, 5 / MYR_PER_TIME);
    const faded = await render(0, 0, 0.05, 13 / MYR_PER_TIME);
    result.emission = active[0] > waiting[0] && waiting[0] === faded[0];
    sim.associationCount = 0;
    delete sim.starRanges;
    // No clouds in this scene. Even an empty heat map must finish loading.
    renderer.resetExposure();
    await render(0, 0, 1, 0, 0, true);
    await renderer.submitted();
    result.gasReady = renderer.exposed(true) && !renderer.exposed(false);
    await render(0, 0);
    const pending = renderer.submitted();
    renderer.resetExposure();
    await pending;
    result.reset = !renderer.exposed(true) && !renderer.exposed(false);
    for (const b of [
      line,
      target,
      sim.associations,
      sim.pos,
      sim.vel,
      sim.acc,
      sim.colors,
    ])
      b.destroy();
    return result;
  });
  expect(
    // Original field measured 13.16% at mean 0.268. Guard against
    // suppressing contrast by simply changing the exposure.
    r.rms < 0.075 && Math.abs(r.mean - 0.268) < 0.015,
    `uniform starlight RMS contrast ${(r.rms * 100).toFixed(2)}%, mean ${r.mean.toFixed(3)}`,
  );
  expect(r.emission, 'an association illuminates its nebula only while young');
  expect(
    r.gasReady && r.reset,
    'gas-first startup and scene reset during exposure readback',
  );
  expect(
    r.field[0] < r.point[0] && r.field[1] > r.point[1],
    'unresolved starlight spreads away from the center',
  );
  expect(
    r.dense[0] > r.field[0] && r.dense[1] < r.field[1],
    'neighbor counts shrink the kernel at fixed luminosity',
  );
  expect(
    r.moving[0] > r.paused[0] && r.moving[0] < r.dense[0],
    'diffuse history follows the fading group',
  );
  expect(
    r.panning[0] > r.paused[0] && r.panning[0] < r.dense[0],
    'camera motion reprojects the previous view',
  );
  expect(
    r.moving[3] === r.paused[3] && r.paused[0] === r.jump[0],
    'no trailing light and no history on pause or time jump',
  );
  expect(
    r.wings[2] > r.point[2],
    'telescope wings reach 24 pixels from a bright point',
  );
  expect(
    r.hdr[0] > 0x3c00 && r.hdr[0] < 0x7c00,
    'extended highlights exceed white and stay finite',
  );
}

// 11. Check the half-step velocity against the measured acceleration
// when the frame scheduler changes the step length in either direction.
if (want(11)) {
  const error = await page.evaluate(async () => {
    const {sim, device} = window.galaxyCollision;
    sim.setParticles(
      new Float32Array([0, 0, 0, 1, 2, 0, 0, 1]),
      new Float32Array(8),
      new Uint32Array(2).fill(0xff000000),
      new Float32Array([1, 0]),
      [[0, 1]],
    );
    let oldDt = 0,
      time = 0,
      v = 0,
      x = 2,
      worst = 0;
    for (const dt of [0.08, 0.02, 0.05, 0.08]) {
      const a = (await sim.read('acc'))[4];
      v += (a * (oldDt + dt)) / 2;
      x += v * dt;
      const encoder = device.createCommandEncoder();
      sim.step(encoder, {steps: 1, dt, time});
      device.queue.submit([encoder.finish()]);
      const actual = (await sim.read('pos'))[4];
      worst = Math.max(worst, Math.abs(actual - x));
      oldDt = dt;
      time += dt;
    }
    return v < -0.01 ? worst : Infinity;
  });
  expect(error < 1e-6, `variable-step leapfrog position error ${error}`);
}

// 12. Streaked dust keeps the mean optical depth. A sheet of clouds in a
// sheared gas flow slides past one star; the star's dimming, averaged over
// many positions, must match the sheet's mean opacity with and without
// structure.
if (want(12)) {
  const r = await page.evaluate(async () => {
    const {device} = window.galaxyCollision;
    const {makeRenderer} = await import('./render.js');
    const {KIND} = await import('./galaxies.js');
    const {metalByte} = await import('./populations.js');
    const size = 65;
    const target = device.createTexture({
      size: [size, size],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const renderer = makeRenderer(
      device,
      {getCurrentTexture: () => target},
      target.format,
    );
    renderer.resize(size, size);
    const storage = (data) => {
      const buffer = device.createBuffer({
        size: data.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };
    const N = 3000;
    const side = 1.2;
    const mean = 0.4;
    const mass = (mean * side * side) / (1000 * N);
    let seed = 5;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const base = new Float32Array((N + 1) * 4);
    for (let i = 0; i < N; i++)
      base.set([(rand() - 0.5) * side, (rand() - 0.5) * side, 0, 0], i * 4);
    // the star, behind the sheet
    base.set([0, 0, 1, 1], N * 4);
    const cloud = (KIND.cloud << 24) | (metalByte(0) << 16);
    const colors = new Uint32Array(N + 1).fill(cloud);
    colors[N] = 0xffffffff;
    const acc = new Float32Array((N + 1) * 4);
    for (let i = 0; i < N; i++) acc[i * 4 + 3] = mass;
    // a coarse gas grid flowing as v_x = y, so the clouds are sheared
    const grid = 8;
    const flow = new Int32Array(grid ** 3 * 4);
    for (let z = 0; z < grid; z++)
      for (let y = 0; y < grid; y++)
        for (let x = 0; x < grid; x++) {
          const at = 4 * (x + grid * (y + grid * z));
          flow[at] = Math.round(1000 * ((y + 0.5) * 8 - 32));
          flow[at + 3] = 1000;
        }
    const sim = {
      count: N + 1,
      clouds: [[0, N]],
      pos: storage(base),
      colors: storage(colors),
      acc: storage(acc),
      gasFlow: storage(flow),
      grid,
      gasDensityScale: 1e-6,
    };
    const pixels = device.createBuffer({
      size: 256,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const pos = base.slice();
    const sample = async (structured, dx, dy, heatAmount) => {
      for (let i = 0; i < N; i++) {
        pos[i * 4] = base[i * 4] + dx;
        pos[i * 4 + 1] = base[i * 4 + 1] + dy;
      }
      device.queue.writeBuffer(sim.pos, 0, pos);
      const encoder = device.createCommandEncoder();
      renderer.draw(encoder, sim, {
        viewProj: [4096, 0, 0, 0, 0, 4096, 0, 0, 0, 0, 0, 1, 0, 0, 0, 10],
        brightness: 0.16,
        synthesis: false,
        refDist: 11,
        time: 0,
        photographic: false,
        exposure: 1,
        soft: 0.01,
        saturation: 1,
        bloom: 0,
        starlight: 0,
        structured,
        dust: heatAmount === undefined,
        thermal: heatAmount !== undefined,
        dustAmount: heatAmount ?? 1,
      });
      encoder.copyTextureToBuffer(
        {texture: target, origin: [32, 32]},
        {buffer: pixels},
        [1, 1],
      );
      device.queue.submit([encoder.finish()]);
      await pixels.mapAsync(GPUMapMode.READ);
      const green = new Uint8Array(pixels.getMappedRange())[1];
      pixels.unmap();
      return green;
    };
    const offsets = Array.from({length: 80}, () => [
      (rand() - 0.5) * 0.4,
      (rand() - 0.5) * 0.4,
    ]);
    const out = {plain: [], streaked: []};
    for (const [dx, dy] of offsets) {
      out.plain.push(await sample(false, dx, dy));
      out.streaked.push(await sample(true, dx, dy));
    }
    // Isolate one resolved cloud. Nudge the flow either side of vertical
    // and through zero strain. Neither should flip the cloud's texture.
    sim.clouds = [[0, 1]];
    base.fill(10, 0, N * 4);
    base.set([0, 0, 0, 0], 0);
    acc[3] = (Math.PI * 0.05 ** 2) / 3000;
    device.queue.writeBuffer(sim.acc, 0, acc);
    const probe = async (stretch, sign) => {
      for (let i = 0; i < grid ** 3; i++) {
        const x = (i % grid) * 8 - 28;
        const y = (Math.floor(i / grid) % grid) * 8 - 28;
        flow.set([-stretch * x + sign * y, stretch * y, 0, 10000], i * 4);
      }
      device.queue.writeBuffer(sim.gasFlow, 0, flow);
      const values = [];
      for (const dy of [0.01, 0.02, 0.03, 0.04])
        values.push(await sample(true, 0.006, dy));
      return values;
    };
    out.jumps = [];
    for (const stretch of [10000, 0]) {
      const left = await probe(stretch, -1);
      const right = await probe(stretch, 1);
      out.jumps.push(Math.max(...left.map((g, i) => Math.abs(g - right[i]))));
    }
    // Without shear, four quarter-turns on one ring should recover the
    // analytic profile, even if the four rays see very different knots.
    flow.fill(0);
    device.queue.writeBuffer(sim.gasFlow, 0, flow);
    out.ring = [];
    let x = 0.015,
      y = 0.01;
    out.r2 = (x * x + y * y) / 0.05 ** 2;
    for (let i = 0; i < 4; i++) {
      out.ring.push(await sample(true, x, y));
      [x, y] = [-y, x];
    }
    out.heat = [await sample(true, 0, 0, 1), await sample(true, 0, 0, 4)];
    for (const b of [target, pixels, sim.pos, sim.colors, sim.acc, sim.gasFlow])
      b.destroy();
    return {mean, ...out};
  });
  // check 7's model of the green channel, inverted for optical depth
  const green = (tau) => {
    const rgb = [0.75, 1, 1.3].map((k) => Math.exp(-k * tau));
    const y = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    return (
      255 * (((rgb[1] / y) * Math.asinh(y)) / Math.asinh(100)) ** (1 / 2.2)
    );
  };
  const depth = (g) => {
    let lo = 0;
    let hi = 12;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (green(mid) > g) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const average = (list) =>
    list.reduce((sum, g) => sum + depth(g), 0) / list.length;
  expect(
    r.jumps.every((j) => j <= 1),
    `dust continuity at vertical and zero strain (green channel jumps ${r.jumps})`,
  );
  expect(
    r.heat[0] > 0 && r.heat[0] === r.heat[1],
    `gas heat independent of dust amount (${r.heat})`,
  );
  const profile = 0.62 * (1 - r.r2) ** 2 + 0.38 * 4 * (1 - 4 * r.r2) ** 2;
  const ring = average(r.ring);
  expect(
    Math.abs(ring - profile) < 0.02 &&
      Math.max(...r.ring) > Math.min(...r.ring),
    `single cloud keeps its radial profile (expected ${profile.toFixed(3)}, got ${ring.toFixed(3)})`,
  );
  const plain = average(r.plain);
  const streaked = average(r.streaked);
  console.log(
    `     mean optical depth ${r.mean}: round clouds ${plain.toFixed(3)}, streaks ${streaked.toFixed(3)}`,
  );
  expect(
    Math.abs(plain / r.mean - 1) < 0.1 && Math.abs(streaked / r.mean - 1) < 0.1,
    'streaked dust keeps the mean optical depth',
  );
}

await browser.close();
server.close();
process.exit(failed ? 1 : 0);
