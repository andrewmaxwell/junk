/*
Moves every particle with leapfrog in the gravity of all of them. Velocities
are kept half a step behind positions, so each step is one kick and one
drift (the two half kicks of kick-drift-kick, merged). Gravity is worked out on a grid (particle-mesh): each step, every
particle's mass is shared among the 8 grid cells around it, the grid's
potential is solved with a fast Fourier transform, and each particle feels
the slope of the potential where it is. The grid smooths gravity over about
a cell (1.5 kpc), which stands in for the softening a galaxy simulation
needs anyway.

The grid wraps around (periodic), so each galaxy also feels faint copies of
the others a box-width away (about 2% of their pull at 8 units apart).
Particles that leave the box feel the whole mass as a point at the middle.

Gas is a set of cloud particles that also collide. Each step they add their
mass and momentum to a gas grid, and read what was added the step before:
there are two, used in turn. Each cloud remembers which cells it read, and
clears just those afterwards, as gas fills only a few percent of the cells
(going over the whole grid cost 1.75 ms a step). Where the gas's mean flow converges,
each cloud's velocity is pulled toward the mean, as fast as the flow
converges: streams that run into each other lose their relative motion and
fall inward. A rotating disk's flow doesn't converge, so it's left alone:
pulling every cloud toward its cell's mean also smeared out the rotation
near the middle, and a quiet disk's gas drained inward (20% to 57% of it
within 3 kpc of the middle in 400 Myr).
Each step a cloud may turn into a star cluster, with a chance set by the
gas density around it: a fixed share of the gas is turned into stars each
free-fall time, sqrt(3π / 32Gρ), so it happens faster where gas piles up.

Young stars waiting to be born don't move. At the start of each frame those
whose cloud has turned into stars take their place around it.
*/
import {KIND} from './galaxies.js';

// cells along each side, and half the box's width: cells 0.5 units (1.5 kpc)
export const GRID = 128;
export const BOX = 32;

const CELL = (2 * BOX) / GRID;
const CELLS = GRID ** 3;
const LOG = Math.log2(GRID);
// masses are added up on the grid in fixed point, as atomics need integers
const FIXED = 2 ** 28;
const PI = '3.14159265358979';
// gas momentum is added up in fixed point too, scaled to the clouds' mass
const GAS_FIXED = 2 ** 12;
// the share of gas turned into stars each free-fall time
export const GAS = {efficiency: 0.08};

const common = /* wgsl */ `
const N = ${GRID}u;
const BOX = ${BOX.toFixed(1)};
const CELL = ${CELL.toFixed(6)};
struct Params {
  count: u32,
  dt: f32,
  // the kick, in steps: 1, or 0.5 for the first step (velocities start
  // level with positions), or 0 for the first force evaluation
  kick: f32,
  totalMass: f32,
  time: f32,
  // fixed-point units per unit of gas mass
  gasScale: f32,
}
@group(0) @binding(0) var<uniform> P: Params;
fn wrap(i: i32) -> u32 { return u32((i + i32(N)) % i32(N)); }
fn cell(x: i32, y: i32, z: i32) -> u32 { return wrap(x) + N * (wrap(y) + N * wrap(z)); }
fn inBox(p: vec3f) -> bool { return all(abs(p) < vec3f(BOX - 2.0 * CELL)); }
fn waiting(kind: u32) -> bool { return kind == ${KIND.unbornYoung}u || kind == ${KIND.unbornNebula}u; }
const CLOUD = ${KIND.cloud}u;
const SPENT = ${KIND.spent}u;
// a grid index from a 2D dispatch of 256-wide workgroups
fn gridIndex(id: vec3u) -> u32 { return id.x + id.y * 65535u * 256u; }
`;

// young stars whose cloud has turned into stars appear around it, moving
// with it and feeling what it feels
const birthCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> acc: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> colors: array<u32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.count) { return; }
  let color = colors[i];
  let kind = color >> 24u;
  if (!waiting(kind)) { return; }
  let cloud = u32(vel[i].w);
  if (colors[cloud] >> 24u != SPENT) { return; }
  // the cloud's w is when it turned into stars
  pos[i] = pos[cloud] + vec4f(pos[i].xyz, 0.0);
  vel[i] = vec4f(vel[i].xyz + vel[cloud].xyz, 0.0);
  acc[i] = vec4f(acc[cloud].xyz, 0.0);
  colors[i] = (color & 0xffffffu) | ((kind - 2u) << 24u);
}`;

/*
A kick, a drift, and the particle's mass onto the grid (cloud in cell). Gas
also collides with the gas around it, may turn into stars, and adds its
mass and momentum to the gas grid.
*/
const driftCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read> acc: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> colors: array<u32>;
@group(0) @binding(5) var<storage, read_write> rho: array<atomic<i32>>;
// the gas's momentum and mass in each cell, in fixed point: added up this
// step, and as of the last step
@group(0) @binding(6) var<storage, read_write> gasSum: array<atomic<i32>>;
@group(0) @binding(7) var<storage, read> gasLast: array<vec4i>;

// the 8 cells around p and their shares
struct Near { c: vec3i, f: vec3f }
fn near(p: vec3f) -> Near {
  let u = (p + BOX) / CELL - 0.5;
  return Near(vec3i(floor(u)), u - floor(u));
}
fn corner(k: i32) -> vec3i { return vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1); }
fn share(n: Near, o: vec3i) -> f32 {
  let w = select(1.0 - n.f, n.f, o == vec3i(1));
  return w.x * w.y * w.z;
}
// how the share changes as p moves
fn slope(n: Near, o: vec3i) -> vec3f {
  let w = select(1.0 - n.f, n.f, o == vec3i(1));
  let s = select(vec3f(-1.0), vec3f(1.0), o == vec3i(1)) / CELL;
  return s * vec3f(w.y * w.z, w.x * w.z, w.x * w.y);
}

fn hash(x: u32) -> u32 {
  let s = x * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.count) { return; }
  var kind = colors[i] >> 24u;
  if (waiting(kind)) { return; }
  let a = acc[i];
  var v = vel[i].xyz + a.xyz * (P.dt * P.kick);
  var w = pos[i].w;
  // for a cloud: which cells of the last step's gas grid to clear, plus 1
  var read = 0.0;
  if (kind == CLOUD && inBox(pos[i].xyz)) {
    // the gas around it as of the last step: momentum and mass
    let n = near(pos[i].xyz);
    read = f32(cell(n.c.x, n.c.y, n.c.z) + 1u);
    var around: array<vec4f, 8>;
    var g = vec4f(0);
    for (var k = 0; k < 8; k++) {
      let o = corner(k);
      around[k] = vec4f(gasLast[cell(n.c.x + o.x, n.c.y + o.y, n.c.z + o.z)]) / P.gasScale;
      g += around[k] * share(n, o);
    }
    if (g.w > 0.0) {
      // the mean flow here, and how fast it converges (minus its divergence)
      let mean = g.xyz / g.w;
      var converge = 0.0;
      for (var k = 0; k < 8; k++) {
        let c = around[k];
        let flow = select(mean, c.xyz / c.w, c.w > 0.0);
        converge -= dot(flow, slope(n, corner(k)));
      }
      v = mix(v, mean, 1.0 - exp(-max(0.0, converge) * P.dt));
      let density = g.w / (CELL * CELL * CELL);
      let rate = ${GAS.efficiency.toFixed(4)} * sqrt(32.0 * density / (3.0 * ${PI}));
      // a random number from where it is, which changes every step
      let p = bitcast<vec3u>(pos[i].xyz);
      let r = f32(hash(p.x ^ hash(p.y ^ hash(p.z ^ i))) >> 8u) / 16777216.0;
      if (r < 1.0 - exp(-rate * P.dt)) {
        kind = SPENT;
        w = P.time;
        colors[i] = (colors[i] & 0xffffffu) | (SPENT << 24u);
      }
    }
  }
  let p = pos[i].xyz + v * P.dt;
  pos[i] = vec4f(p, w);
  vel[i] = vec4f(v, read);
  // mass rides in acc.w
  if (a.w == 0.0 || !inBox(p)) { return; }
  let n = near(p);
  for (var k = 0; k < 8; k++) {
    let o = corner(k);
    let at = cell(n.c.x + o.x, n.c.y + o.y, n.c.z + o.z);
    let m = a.w * share(n, o);
    atomicAdd(&rho[at], i32(round(m * ${FIXED.toFixed(1)})));
    if (kind == CLOUD) {
      let q = vec4f(v * m, m) * P.gasScale;
      for (var d = 0u; d < 4u; d++) {
        atomicAdd(&gasSum[at * 4u + d], i32(round(q[d])));
      }
    }
  }
}`;

/*
Fourier transforms of every line of the grid along one axis: one workgroup
per line, radix 2 in shared memory. The grid's memory traffic is most of the
cost, so the first and middle passes do more than transform:
- along x, forward, it reads the mass grid (clearing it for the next step)
  as density;
- along z it transforms forward, solves Poisson's equation, and transforms
  back, all in shared memory. Poisson's equation uses the grid's own
  Laplacian, so the potential's finite differences come out exact:
  φ = -4πρ / k².
*/
const fftCode = (kind) => /* wgsl */ `${common}
struct Line { stride: u32, strideA: u32, strideB: u32, sign: f32 }
@group(0) @binding(1) var<storage, read_write> grid: array<vec2f>;
@group(0) @binding(2) var<uniform> line: Line;
${kind === 'density' ? `@group(0) @binding(3) var<storage, read_write> rho: array<atomic<i32>>;` : ''}
var<workgroup> buf: array<vec2f, ${GRID}>;
const HALF = ${GRID / 2}u;

fn reversed(j: u32) -> u32 { return reverseBits(j) >> ${32 - LOG}u; }

// buf holds a line in bit-reversed order; leaves it transformed, in order
fn transform(t: u32, sign: f32) {
  workgroupBarrier();
  for (var s = 0u; s < ${LOG}u; s++) {
    let half = 1u << s;
    let k = t % half;
    let i = (t / half) * 2u * half + k;
    let angle = sign * ${PI} * f32(k) / f32(half);
    let w = vec2f(cos(angle), sin(angle));
    let a = buf[i];
    let b = buf[i + half];
    let bw = vec2f(b.x * w.x - b.y * w.y, b.x * w.y + b.y * w.x);
    buf[i] = a + bw;
    buf[i + half] = a - bw;
    workgroupBarrier();
  }
}

@compute @workgroup_size(${GRID / 2})
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  _ = P.count;
  let t = lid.x;
  let base = wg.x * line.strideA + wg.y * line.strideB;
  for (var e = 0u; e < 2u; e++) {
    let j = t + e * HALF;
    let at = base + j * line.stride;
    ${
      kind === 'density'
        ? `let m = f32(atomicExchange(&rho[at], 0)) / ${FIXED.toFixed(1)};
    buf[reversed(j)] = vec2f(m / (CELL * CELL * CELL), 0.0);`
        : `buf[reversed(j)] = grid[at];`
    }
  }
  transform(t, line.sign);
  ${
    kind === 'solve'
      ? `// Poisson's equation, then back into bit-reversed order to transform
  // back. Lines run along z, so wg.x and wg.y are the x and y wave numbers.
  var keep: array<vec2f, 2>;
  for (var e = 0u; e < 2u; e++) {
    let j = t + e * HALF;
    let s = sin(${PI} * vec3f(f32(wg.x), f32(wg.y), f32(j)) / f32(N));
    let k2 = 4.0 / (CELL * CELL) * dot(s, s);
    keep[e] = select(buf[j] * (-4.0 * ${PI} / k2), vec2f(0.0), k2 == 0.0);
  }
  workgroupBarrier();
  for (var e = 0u; e < 2u; e++) {
    buf[reversed(t + e * HALF)] = keep[e];
  }
  transform(t, -line.sign);
  for (var e = 0u; e < 2u; e++) {
    let j = t + e * HALF;
    grid[base + j * line.stride] = buf[j] / f32(N);
  }`
      : `let scale = select(1.0, 1.0 / f32(N), line.sign > 0.0);
  for (var e = 0u; e < 2u; e++) {
    let j = t + e * HALF;
    grid[base + j * line.stride] = buf[j] * scale;
  }`
  }
}`;

// clouds clear the cells of the gas grid they read this step, so it can be
// added up again next step
const clearCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> vel: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var<storage, read_write> gasLast: array<vec4i>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.count) { return; }
  let kind = colors[i] >> 24u;
  let read = vel[i].w;
  if ((kind != CLOUD && kind != SPENT) || read <= 0.0) { return; }
  let c = u32(read) - 1u;
  let x = i32(c % N);
  let y = i32((c / N) % N);
  let z = i32(c / (N * N));
  for (var k = 0; k < 8; k++) {
    gasLast[cell(x + (k & 1), y + ((k >> 1) & 1), z + ((k >> 2) & 1))] = vec4i(0);
  }
}`;

// the pull at each cell: minus the potential's slope
const forceCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> grid: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> force: array<vec4f>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  _ = P.count;
  let i = gridIndex(id);
  if (i >= N * N * N) { return; }
  let x = i32(i % N);
  let y = i32((i / N) % N);
  let z = i32(i / (N * N));
  let slope = vec3f(
    grid[cell(x + 1, y, z)].x - grid[cell(x - 1, y, z)].x,
    grid[cell(x, y + 1, z)].x - grid[cell(x, y - 1, z)].x,
    grid[cell(x, y, z + 1)].x - grid[cell(x, y, z - 1)].x,
  );
  force[i] = vec4f(-slope / (2.0 * CELL), 0.0);
}`;

// the pull where each particle is, shared back from the same 8 cells, and
// for the next kick
const pullCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> acc: array<vec4f>;
@group(0) @binding(3) var<storage, read> colors: array<u32>;
@group(0) @binding(4) var<storage, read> force: array<vec4f>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.count || waiting(colors[i] >> 24u)) { return; }
  let p = pos[i].xyz;
  var a = vec3f(0);
  if (inBox(p)) {
    let u = (p + BOX) / CELL - 0.5;
    let c = vec3i(floor(u));
    let f = u - floor(u);
    for (var k = 0; k < 8; k++) {
      let o = vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
      let w = select(1.0 - f, f, o == vec3i(1));
      a += force[cell(c.x + o.x, c.y + o.y, c.z + o.z)].xyz * (w.x * w.y * w.z);
    }
  } else {
    let r2 = dot(p, p);
    a = -p * P.totalMass / (r2 * sqrt(r2));
  }
  acc[i] = vec4f(a, acc[i].w);
}`;

export const makeSim = (device) => {
  const pipeline = (code) =>
    device.createComputePipeline({
      layout: 'auto',
      compute: {module: device.createShaderModule({code}), entryPoint: 'main'},
    });
  const pipes = {
    birth: pipeline(birthCode),
    drift: pipeline(driftCode),
    clear: pipeline(clearCode),
    density: pipeline(fftCode('density')),
    fft: pipeline(fftCode('line')),
    solve: pipeline(fftCode('solve')),
    force: pipeline(forceCode),
    pull: pipeline(pullCode),
  };
  const storage = (size) =>
    device.createBuffer({
      size,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_DST |
        GPUBufferUsage.COPY_SRC,
    });
  const uniform = (size) =>
    device.createBuffer({
      size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  const params = uniform(32);
  // the same, for a first step's half kick
  const firstParams = uniform(32);
  // whether the next step is the first since setParticles
  let fresh = true;
  const rho = storage(CELLS * 4);
  const grid = storage(CELLS * 8);
  const force = storage(CELLS * 16);
  // the two gas grids, and which one this step adds up into
  const gasGrids = [storage(CELLS * 16), storage(CELLS * 16)];
  let flip = 0;
  // a line along each axis: step along it, then steps between lines (the
  // first is the line's x, or y for lines along x), and forward (-1) or
  // back (+1)
  const line = (strides, sign) => {
    const buf = uniform(16);
    const data = new ArrayBuffer(16);
    new Uint32Array(data, 0, 3).set(strides);
    new Float32Array(data, 12, 1)[0] = sign;
    device.queue.writeBuffer(buf, 0, data);
    return buf;
  };
  const X = [1, GRID, GRID * GRID];
  const Y = [GRID, 1, GRID * GRID];
  const Z = [GRID * GRID, 1, GRID];
  const group = (pipe, buffers) =>
    device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({
        binding,
        resource: {buffer},
      })),
    });
  // forward along x (from the masses) and y, along z and back, back along
  // y and x
  const transforms = [
    [pipes.density, group(pipes.density, [params, grid, line(X, -1), rho])],
    [pipes.fft, group(pipes.fft, [params, grid, line(Y, -1)])],
    [pipes.solve, group(pipes.solve, [params, grid, line(Z, -1)])],
    [pipes.fft, group(pipes.fft, [params, grid, line(Y, 1)])],
    [pipes.fft, group(pipes.fft, [params, grid, line(X, 1)])],
  ];
  const forceGroup = group(pipes.force, [params, grid, force]);
  const gridWorkgroups = CELLS / 256;
  const gridDispatch = [
    Math.min(gridWorkgroups, 65535),
    Math.ceil(gridWorkgroups / 65535),
  ];

  const sim = {count: 0, pos: null, vel: null, colors: null, clouds: []};
  let groups = {};
  let owned = [];
  let totalMass = 0;
  let gasScale = 1;
  // where to look for each galaxy's middle: a run of its bulge particles
  let markers = [];
  let readback = null;
  let reading = false;

  const run = (pass, pipe, g, x, y = 1) => {
    pass.setPipeline(pipe);
    pass.setBindGroup(0, g);
    pass.dispatchWorkgroups(x, y);
  };
  const writeParams = (buf, dt, kick, time) => {
    const data = new ArrayBuffer(32);
    new Uint32Array(data, 0, 1)[0] = sim.count;
    new Float32Array(data, 4, 5).set([dt, kick, totalMass, time, gasScale]);
    device.queue.writeBuffer(buf, 0, data);
  };
  // kick and drift, then gravity for the next kick: one step
  const step = (pass, first = false) => {
    const particles = Math.ceil(sim.count / 256);
    run(pass, pipes.drift, groups.drift[first ? 1 : 0][flip], particles);
    run(pass, pipes.clear, groups.clear[flip], particles);
    flip = 1 - flip;
    for (const [pipe, g] of transforms) run(pass, pipe, g, GRID, GRID);
    run(pass, pipes.force, forceGroup, ...gridDispatch);
    run(pass, pipes.pull, groups.pull, particles);
  };

  // all the particles: pos, vel and colors as galaxies.js makes them, and
  // each one's mass. `cores` lists [first, count] of each galaxy's bulge.
  sim.setParticles = (pos, vel, colors, mass, cores) => {
    for (const b of owned) b.destroy();
    sim.count = colors.length;
    const make = (data) => {
      const buf = storage(Math.max(16, data.byteLength));
      device.queue.writeBuffer(buf, 0, data);
      return buf;
    };
    // the pull on each particle, and its mass in w
    const acc = new Float32Array(sim.count * 4);
    totalMass = 0;
    // a cloud's whole mass is GAS_FIXED units
    let cloud = 0;
    for (let i = 0; i < sim.count; i++) {
      acc[i * 4 + 3] = mass[i];
      totalMass += mass[i];
      if (colors[i] >>> 24 === KIND.cloud) cloud = Math.max(cloud, mass[i]);
    }
    gasScale = GAS_FIXED / (cloud || 1);
    sim.pos = make(pos);
    sim.vel = make(vel);
    sim.colors = make(colors);
    sim.acc = make(acc);
    markers = cores.map(([first, count]) => [first, Math.min(64, count)]);
    const size = markers.reduce((s, [, n]) => s + n * 16, 0);
    readback = device.createBuffer({
      size: Math.max(16, size),
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    owned = [sim.pos, sim.vel, sim.colors, sim.acc, readback];
    // runs of clouds [first, count], gas or spent, for drawing dust
    sim.clouds = [];
    for (let i = 0; i < sim.count; i++) {
      const kind = colors[i] >>> 24;
      if (kind !== KIND.cloud && kind !== KIND.spent) continue;
      const last = sim.clouds.at(-1);
      if (last && last[0] + last[1] === i) last[1]++;
      else sim.clouds.push([i, 1]);
    }
    reading = false;
    groups = {
      birth: group(pipes.birth, [
        params,
        sim.pos,
        sim.vel,
        sim.acc,
        sim.colors,
      ]),
      // [usual, first step][which gas grid adds up]
      drift: [params, firstParams].map((prm) =>
        [0, 1].map((f) =>
          group(pipes.drift, [
            prm,
            sim.pos,
            sim.vel,
            sim.acc,
            sim.colors,
            rho,
            gasGrids[f],
            gasGrids[1 - f],
          ]),
        ),
      ),
      clear: [0, 1].map((f) =>
        group(pipes.clear, [params, sim.vel, sim.colors, gasGrids[1 - f]]),
      ),
      pull: group(pipes.pull, [params, sim.pos, sim.acc, sim.colors, force]),
    };
    // the first pull, without moving anything
    writeParams(params, 0, 0, 0);
    fresh = true;
    const encoder = device.createCommandEncoder();
    for (const g of gasGrids) encoder.clearBuffer(g);
    const pass = encoder.beginComputePass();
    step(pass);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };

  // `steps` steps of dt, starting at `time`
  sim.step = (encoder, {steps, dt, time}) => {
    writeParams(params, dt, 1, time);
    writeParams(firstParams, dt, 0.5, time);
    const pass = encoder.beginComputePass();
    run(pass, pipes.birth, groups.birth, Math.ceil(sim.count / 256));
    for (let s = 0; s < steps; s++) {
      step(pass, fresh);
      fresh = false;
    }
    pass.end();
  };

  /*
  Where each galaxy's middle is, from the median of a few of its bulge
  particles, read back from the GPU. Resolves to null if a reading is
  already under way or the particles have been replaced meanwhile.
  */
  sim.cores = async () => {
    if (reading || !readback) return null;
    reading = true;
    const buf = readback;
    const list = markers;
    const encoder = device.createCommandEncoder();
    let at = 0;
    for (const [first, n] of list) {
      encoder.copyBufferToBuffer(sim.pos, first * 16, buf, at, n * 16);
      at += n * 16;
    }
    device.queue.submit([encoder.finish()]);
    try {
      await buf.mapAsync(GPUMapMode.READ);
    } catch {
      // destroyed by a restart
      return null;
    }
    const data = new Float32Array(buf.getMappedRange().slice(0));
    buf.unmap();
    reading = false;
    if (buf !== readback) return null;
    at = 0;
    return list.map(([, n]) => {
      const middle = [0, 1, 2].map((k) => {
        const xs = Array.from({length: n}, (_, j) => data[(at + j) * 4 + k]);
        return xs.sort((a, b) => a - b)[n >> 1];
      });
      at += n;
      return middle;
    });
  };

  // every particle's pos, vel, acc or colors, for checks
  sim.read = async (which = 'pos') => {
    const size = sim.count * (which === 'colors' ? 4 : 16);
    const buf = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(sim[which], 0, buf, 0, size);
    device.queue.submit([encoder.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const Type = which === 'colors' ? Uint32Array : Float32Array;
    const out = new Type(buf.getMappedRange().slice(0));
    buf.destroy();
    return out;
  };

  return sim;
};
