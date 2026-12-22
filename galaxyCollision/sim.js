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
the others a box-width away; the even background the periodic solve assumes
is taken back out (BACKGROUND), which leaves those copies' pull at under 1%
of the true pull out to 16 units.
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
Gas carries specific internal energy in pos.w until conversion, then the
same field holds the cluster birth time. Thermal pressure acts across grid
faces, shocks and young clusters heat the gas, and denser gas cools faster.
Only a temperature-dependent share converts per local free-fall time.

Young stars waiting to be born don't move. At the end of each step those
whose cloud has turned into stars take their place around it.
*/
import {makeDiagnostics} from './diagnostics.js';
import {KIND, MOLECULAR_COLUMN, MYR_PER_TIME} from './galaxies.js';

// cells along each side, and half the box's width: cells 0.5 units (1.5 kpc)
export const GRID = 128;
export const BOX = 32;

// masses are added up on the grid in fixed point, as atomics need integers
const FIXED = 2 ** 28;
const PI = '3.14159265358979';
// gas momentum is added up in fixed point too, scaled to the clouds' mass
const GAS_FIXED = 2 ** 12;
// the share of molecular gas turned into stars each free-fall time of the gas
// around it, on the 128³ grid. Finer cells resolve denser gas in a thin disk, so it
// scales with the square root of the cell size: on the 256³ grid, at 0.08 a
// quiet disk kept 53% of its gas after 1 Gyr instead of 62%. A quiet disk
// now keeps about 65%, a bit over two billion years to use it
// up. (It was 0.06 when thin gas formed stars too.)
export const GAS = {efficiency: 0.105};

// every shader, for a grid of GRID cells along each side, with Fourier
// transforms done LINES lines to a workgroup
const shaders = (GRID, LINES) => {
  const CELL = (2 * BOX) / GRID;
  // (GAS.efficiency is for 128 cells across)
  const EFFICIENCY = GAS.efficiency * Math.sqrt(128 / GRID);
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
  feedback: f32,
}
@group(0) @binding(0) var<uniform> P: Params;
fn wrap(i: i32) -> u32 { return u32((i + i32(N)) % i32(N)); }
fn cell(x: i32, y: i32, z: i32) -> u32 { return wrap(x) + N * (wrap(y) + N * wrap(z)); }
fn inBox(p: vec3f) -> bool { return all(abs(p) < vec3f(BOX - 2.0 * CELL)); }
/*
The periodic solve drops the mean density (k = 0), as if the box were filled
with an even sea of negative mass. That sea pushes every pair apart with
(4π/3) m / L³ times their separation: 6% of a point mass's pull at 16 units,
13% at 20, where wide encounters swing out. Taking it back out, about the
center of mass (the origin, where every scene is made), leaves the cubic
images' far smaller pull. Its potential, (2π/3) M / L³ × r², is in
diagnostics.js.
*/
const BACKGROUND = -4.0 * ${PI} / (3.0 * 8.0 * BOX * BOX * BOX);
fn waiting(kind: u32) -> bool { return kind == ${KIND.unbornYoung}u; }
// Specific internal energy in squared simulation velocity units.
const FLOOR_U = 0.00018;
const MAX_U = 0.08;
const HEAT_SCALE = 256.0;
const CLOUD = ${KIND.cloud}u;
const SPENT = ${KIND.spent}u;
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
  // The previous gravitational force is already on the particles. Reuse
  // its 8 bytes per cell for gas energy and stellar heating until the FFT.
  // Clear only corners touched by gas. Empty cells are never sampled.
  const heatCode = (clear) => /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var<storage, read> acc: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> heat: array<atomic<u32>>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.count) { return; }
  let kind = colors[i] >> 24u;
  if (kind != CLOUD && kind != SPENT) { return; }
  let m = acc[i].w;
  if (m <= 0.0 || !inBox(pos[i].xyz)) { return; }
  let n = near(pos[i].xyz);
  let age = (P.time - pos[i].w) * ${MYR_PER_TIME};
  if (kind == SPENT && (age < 3.0 || age >= 30.0)) { return; }
  for (var k=0; k<8; k++) {
    let o = corner(k);
    let c = n.c + o;
    let at = 2u * cell(c.x,c.y,c.z);
    ${
      clear
        ? `
    atomicStore(&heat[at],0u);
    atomicStore(&heat[at+1u],0u);`
        : `
    let scaled = m * share(n,o) * P.gasScale;
    if (kind == CLOUD) {
      atomicAdd(&heat[at],u32(round(scaled * HEAT_SCALE * max(pos[i].w,FLOOR_U))));
    } else {
      atomicAdd(&heat[at+1u],u32(round(scaled)));
    }`
    }
  }
}`;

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
@group(0) @binding(8) var<storage, read> heat: array<vec2u>;

// Pressure times cell volume for gamma=5/3. A harmonic face pressure
// gives opposite impulses on the two sides and vanishes at a vacuum.
fn pressure(at: u32) -> f32 {
  if (gasLast[at].w <= 0) { return 0.0; }
  return (2.0/3.0) * f32(heat[at].x) / HEAT_SCALE;
}
fn face(p: f32, at: u32) -> f32 {
  let q = pressure(at);
  return 2.0 * p * q / max(p+q, 1e-9);
}
fn pressureKick(at: u32, m: f32) -> vec3f {
  let p = pressure(at);
  let row = N*N;
  return vec3f(face(p,at-1u)-face(p,at+1u),
               face(p,at-N)-face(p,at+N),
               face(p,at-row)-face(p,at+row)) * (P.dt / (CELL*m));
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
  // gasLast contains pre-kick velocities. Mix at that same time so a
  // converging flow never damps the gravity kick common to all clouds.
  var v = vel[i].xyz;
  var w = pos[i].w;
  // for a cloud: which cells of the last step's gas grid to clear, plus 1
  var read = 0.0;
  if (kind == CLOUD) { w = max(w,FLOOR_U); }
  if (kind == CLOUD && inBox(pos[i].xyz)) {
    // the gas around it as of the last step: momentum and mass
    let n = near(pos[i].xyz);
    read = f32(cell(n.c.x, n.c.y, n.c.z) + 1u);
    var around: array<vec4f, 8>;
    var g = vec4f(0);
    var dv = vec3f(0);
    var feedback = 0.0;
    for (var k = 0; k < 8; k++) {
      let o = corner(k);
      let at = cell(n.c.x + o.x, n.c.y + o.y, n.c.z + o.z);
      let m = f32(gasLast[at].w);
      if (m > 0.0 && P.dt > 0.0) {
        dv += pressureKick(at,m) * share(n,o);
        feedback += f32(heat[at].y) * share(n,o) / m;
      }
      around[k] = vec4f(gasLast[at]) / P.gasScale;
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
      let density = g.w / (CELL * CELL * CELL);
      let relative = v - mean;
      let retained = exp(-max(0.0,converge) * P.dt);
      // Dissipated relative kinetic energy heats the gas. Adiabatic work,
      // continuous thermal feedback from new clusters and a density-dependent
      // relaxation to a cold phase are approximate below the mesh scale.
      let shock = 0.5 * dot(relative,relative) * (1.0-retained*retained);
      let work = exp(clamp((2.0/3.0)*converge*P.dt,-0.5,0.5));
      let injected = feedback * P.feedback * P.dt * ${MYR_PER_TIME} / 27.0;
      let cooling = clamp(sqrt(density / 0.001),0.2,2.0);
      let excess = max(0.0,w*work + shock + injected - FLOOR_U);
      w = min(MAX_U,FLOOR_U + excess * exp(-P.dt*cooling));
      v += (mean - v)*(1.0-retained) + dv;
      let cold = 1.0 / (1.0 + (w-FLOOR_U)/0.004);
      // Only molecular gas forms stars, which takes a thick enough column of
      // it (see MOLECULAR_COLUMN). Sharing a thin sheet's mass over the cells
      // and back spreads it by 1.5 cells, on any grid.
      let column = 1.5 * g.w / (CELL * CELL * ${MOLECULAR_COLUMN.toExponential(4)});
      let molecular = column * column / (1.0 + column * column);
      let rate = cold * molecular * ${EFFICIENCY.toFixed(4)} * sqrt(32.0 * density / (3.0 * ${PI}));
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
  v += a.xyz * (P.dt * P.kick);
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
The density is real, so its transform needs only half the numbers: pairs of
cells along x, ρ(2m) + iρ(2m + 1), are packed into one complex value (M = N/2
of them along x), transformed as a grid half as wide, and untangled into the
true spectrum while solving Poisson's equation. Every pass then moves half
as much memory, which is most of the cost.

Fourier transforms go along one axis at a time, radix 2 in shared memory.
Each workgroup does several neighboring lines at once, and its threads read
and write them in the order they lie in memory: along the line for lines
along x, across the lines (neighboring x) for lines along y and z. With one
line per workgroup, the y and z passes read values 1 KB or 256 KB apart and
took 3 to 4 times as long as the x passes (256³: 84 ms a step).

The passes do more than transform:
- forward along x it reads the mass grid as density (clearing it for the
  next step) and packs it;
- along z it transforms forward, solves Poisson's equation, and transforms
  back, all in shared memory. It reads the lines at minus its wave numbers
  too, which untangling needs, so it writes into a second grid rather than
  over lines another workgroup is reading. Poisson's equation uses the grid's
  own Laplacian, so the potential's finite differences come out exact:
  φ = -4πρ / k²;
- back along x it unpacks the real potential.
*/
  const fftCode = (kind) => {
    // values per line, lines per workgroup (the solve pass also loads as many
    // partner lines), and threads
    const len = kind === 'density' || kind === 'potential' ? GRID / 2 : GRID;
    const lines = kind === 'solve' ? LINES / 2 : LINES;
    const loaded = kind === 'solve' ? 2 * lines : lines;
    const threads = Math.min(256, (loaded * len) / 2);
    return /* wgsl */ `${common}
struct Line { stride: u32, strideA: u32, strideB: u32, sign: f32 }
@group(0) @binding(1) var<storage, read_write> grid: array<vec2f>;
@group(0) @binding(2) var<uniform> line: Line;
${kind === 'density' ? `@group(0) @binding(3) var<storage, read_write> rho: array<atomic<i32>>;` : ''}
${kind === 'potential' ? `@group(0) @binding(3) var<storage, read_write> phi: array<f32>;` : ''}
${kind === 'solve' ? `@group(0) @binding(3) var<storage, read_write> out: array<vec2f>;` : ''}
const LEN = ${len}u;
const LINES = ${lines}u;
const LOADED = ${loaded}u;
const THREADS = ${threads}u;
const M = ${GRID / 2}u;
var<workgroup> buf: array<vec2f, ${loaded * len}>;

fn reversed(j: u32) -> u32 { return reverseBits(j) >> ${32 - Math.log2(len)}u; }

// the e-th of n values this thread reads or writes in lines of count lines:
// which line, and where on it
fn spot(t: u32, e: u32, count: u32) -> vec2u {
  let n = e * THREADS + t;
  return select(vec2u(n % count, n / count), vec2u(n / LEN, n % LEN), line.stride == 1u);
}

fn mul(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
fn conj(a: vec2f) -> vec2f { return vec2f(a.x, -a.y); }
fn turn(angle: f32) -> vec2f { return vec2f(cos(angle), sin(angle)); }

// buf's first lines are in bit-reversed order; leaves them transformed, in
// order. One function for each count of lines, so its loops have fixed bounds.
${[...new Set([lines, loaded])]
  .map(
    (count) => `fn transform${count}(t: u32, sign: f32) {
  workgroupBarrier();
  for (var s = 0u; s < ${Math.log2(len)}u; s++) {
    let half = 1u << s;
    for (var e = 0u; e < ${(count * len) / 2 / threads}u; e++) {
      let n = e * THREADS + t;
      let m = n % (LEN / 2u);
      let k = m % half;
      let i = (n / (LEN / 2u)) * LEN + (m / half) * 2u * half + k;
      let bw = mul(buf[i + half], turn(sign * ${PI} * f32(k) / f32(half)));
      let a = buf[i];
      buf[i] = a + bw;
      buf[i + half] = a - bw;
    }
    workgroupBarrier();
  }
}`,
  )
  .join('\n')}

${
  kind === 'solve'
    ? `// -4π / k² for the grid's Laplacian, at full-grid wave numbers k
fn green(k: vec3u) -> f32 {
  let s = sin(${PI} * vec3f(k) / f32(N));
  let k2 = 4.0 / (CELL * CELL) * dot(s, s);
  return select(-4.0 * ${PI} / k2, 0.0, k2 == 0.0);
}`
    : ''
}

@compute @workgroup_size(${threads})
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  _ = P.count;
  let t = lid.x;
  let first = wg.x * LINES;
  ${
    kind === 'solve'
      ? `// lines along z at packed x p and y q, and the partner lines at -p, -q
  let q = wg.y;
  for (var e = 0u; e < ${(loaded * len) / threads}u; e++) {
    let s = spot(t, e, LOADED);
    let own = s.x < LINES;
    let p = first + s.x % LINES;
    let at = select(vec2u((M - p) % M, (N - q) % N), vec2u(p, q), own);
    buf[s.x * LEN + reversed(s.y)] = grid[at.x * line.strideA + at.y * line.strideB + s.y * line.stride];
  }
  transform${loaded}(t, -1.0);
  // untangle: Z = E + iO from the even and odd cells' spectra, which are
  // each Hermitian, so Z at minus the wave numbers separates them; the true
  // spectrum at kx = p and p + M is then E ± e^(-2πip/N) O. Solve there,
  // and tangle back.
  var keep: array<vec2f, ${(lines * len) / threads}>;
  for (var e = 0u; e < ${(lines * len) / threads}u; e++) {
    let s = spot(t, e, LINES);
    let p = first + s.x;
    let z = buf[s.x * LEN + s.y];
    let zc = conj(buf[(LINES + s.x) * LEN + (LEN - s.y) % LEN]);
    let even = (z + zc) * 0.5;
    let d = (z - zc) * 0.5;
    let odd = vec2f(d.y, -d.x);
    let w = turn(-2.0 * ${PI} * f32(p) / f32(N));
    let wo = mul(w, odd);
    let a = (even + wo) * green(vec3u(p, q, s.y));
    let b = (even - wo) * green(vec3u(p + M, q, s.y));
    let e2 = (a + b) * 0.5;
    let o2 = mul((a - b) * 0.5, conj(w));
    keep[e] = e2 + vec2f(-o2.y, o2.x);
  }
  workgroupBarrier();
  for (var e = 0u; e < ${(lines * len) / threads}u; e++) {
    let s = spot(t, e, LINES);
    buf[s.x * LEN + reversed(s.y)] = keep[e];
  }
  transform${lines}(t, 1.0);
  for (var e = 0u; e < ${(lines * len) / threads}u; e++) {
    let s = spot(t, e, LINES);
    out[(first + s.x) * line.strideA + q * line.strideB + s.y * line.stride] = buf[s.x * LEN + s.y] / f32(LEN);
  }`
      : `let base = first * line.strideA + wg.y * line.strideB;
  for (var e = 0u; e < ${(loaded * len) / threads}u; e++) {
    let s = spot(t, e, LINES);
    ${
      kind === 'density'
        ? `// two cells of the mass grid, x = 2m and 2m + 1, as one value
    let at = 2u * s.y + N * (first + s.x) + N * N * wg.y;
    let m = vec2f(f32(atomicExchange(&rho[at], 0)), f32(atomicExchange(&rho[at + 1u], 0)));
    buf[s.x * LEN + reversed(s.y)] = m / (${FIXED.toFixed(1)} * CELL * CELL * CELL);`
        : `buf[s.x * LEN + reversed(s.y)] = grid[base + s.x * line.strideA + s.y * line.stride];`
    }
  }
  transform${lines}(t, line.sign);
  let scale = select(1.0, 1.0 / f32(LEN), line.sign > 0.0);
  for (var e = 0u; e < ${(loaded * len) / threads}u; e++) {
    let s = spot(t, e, LINES);
    let v = buf[s.x * LEN + s.y] * scale;
    ${
      kind === 'potential'
        ? `// back to two real cells
    let at = 2u * s.y + N * (first + s.x) + N * N * wg.y;
    phi[at] = v.x;
    phi[at + 1u] = v.y;`
        : `grid[base + s.x * line.strideA + s.y * line.stride] = v;`
    }
  }`
  }
}`;
  };

  // clouds clear the cells of the gas grid they read this step, so it can be
  // added up again next step
  const clearCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> vel: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var<storage, read_write> gasLast: array<atomic<i32>>;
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
    let at = cell(x + (k & 1), y + ((k >> 1) & 1), z + ((k >> 2) & 1));
    for(var d=0u;d<4u;d++){ atomicStore(&gasLast[4u*at+d],0); }
  }
}`;

  // the pull at each cell, minus the potential's slope, in 16-bit floats (their
  // 0.1% rounding is far below the grid's own errors; in 32 bits this pass
  // took longer than all the transforms)
  const forceCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> phi: array<f32>;
@group(0) @binding(2) var<storage, read_write> force: array<vec2u>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  _ = P.count;
  let i = gridIndex(id);
  if (i >= N * N * N) { return; }
  let x = i32(i % N);
  let y = i32((i / N) % N);
  let z = i32(i / (N * N));
  let slope = vec3f(
    phi[cell(x + 1, y, z)] - phi[cell(x - 1, y, z)],
    phi[cell(x, y + 1, z)] - phi[cell(x, y - 1, z)],
    phi[cell(x, y, z + 1)] - phi[cell(x, y, z - 1)],
  );
  let f = -slope / (2.0 * CELL);
  force[i] = vec2u(pack2x16float(f.xy), pack2x16float(vec2f(f.z, 0.0)));
}`;

  // the pull where each particle is, shared back from the same 8 cells, and
  // for the next kick
  const pullCode = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> acc: array<vec4f>;
@group(0) @binding(3) var<storage, read> colors: array<u32>;
@group(0) @binding(4) var<storage, read> force: array<vec2u>;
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
      let f = force[cell(c.x + o.x, c.y + o.y, c.z + o.z)];
      a += vec3f(unpack2x16float(f.x), unpack2x16float(f.y).x) * (w.x * w.y * w.z);
    }
    a += BACKGROUND * P.totalMass * p;
  } else {
    let r2 = dot(p, p);
    a = -p * P.totalMass / (r2 * sqrt(r2));
  }
  acc[i] = vec4f(a, acc[i].w);
}`;

  return {
    common,
    heatCode,
    birthCode,
    driftCode,
    clearCode,
    fftCode,
    forceCode,
    pullCode,
  };
};

export const makeSim = (device, {grid: GRID_SIZE = GRID} = {}) => {
  // as many lines as fit in the workgroup's shared memory, up to 16
  const LINES = Math.min(
    16,
    device.limits.maxComputeWorkgroupStorageSize / (GRID_SIZE * 8),
  );
  const {
    common,
    heatCode,
    birthCode,
    driftCode,
    clearCode,
    fftCode,
    forceCode,
    pullCode,
  } = shaders(GRID_SIZE, LINES);
  const CELLS = GRID_SIZE ** 3;
  const pipeline = (code) =>
    device.createComputePipeline({
      layout: 'auto',
      compute: {module: device.createShaderModule({code}), entryPoint: 'main'},
    });
  const pipes = {
    heat: [pipeline(heatCode(true)), pipeline(heatCode(false))],
    birth: pipeline(birthCode),
    drift: pipeline(driftCode),
    clear: pipeline(clearCode),
    density: pipeline(fftCode('density')),
    fft: pipeline(fftCode('line')),
    potential: pipeline(fftCode('potential')),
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
  // Queue writes precede submission, so each drift in a batch needs its
  // own time and kick. Reuse the buffers across frames and restarts.
  const stepParams = [params];
  // whether the next step is the first since setParticles
  let fresh = true;
  const rho = storage(CELLS * 4);
  // the packed spectrum, and a second copy the solve pass writes into
  const grid = storage(CELLS * 4);
  const solved = storage(CELLS * 4);
  const force = storage(CELLS * 8);
  const phi = storage(CELLS * 4);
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
  // strides on the packed grid, M = N/2 values along x
  const M = GRID_SIZE / 2;
  const X = [1, M, M * GRID_SIZE];
  const Y = [M, 1, M * GRID_SIZE];
  const Z = [M * GRID_SIZE, 1, M];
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
    [
      pipes.density,
      group(pipes.density, [params, grid, line(X, -1), rho]),
      [GRID_SIZE / LINES, GRID_SIZE],
    ],
    [
      pipes.fft,
      group(pipes.fft, [params, grid, line(Y, -1)]),
      [M / LINES, GRID_SIZE],
    ],
    [
      pipes.solve,
      group(pipes.solve, [params, grid, line(Z, -1), solved]),
      [M / (LINES / 2), GRID_SIZE],
    ],
    [
      pipes.fft,
      group(pipes.fft, [params, solved, line(Y, 1)]),
      [M / LINES, GRID_SIZE],
    ],
    [
      pipes.potential,
      group(pipes.potential, [params, solved, line(X, 1), phi]),
      [GRID_SIZE / LINES, GRID_SIZE],
    ],
  ];
  const forceGroup = group(pipes.force, [params, phi, force]);
  const gridWorkgroups = CELLS / 256;
  const gridDispatch = [
    Math.min(gridWorkgroups, 65535),
    Math.ceil(gridWorkgroups / 65535),
  ];

  const sim = {
    feedback: 0.012,
    count: 0,
    pos: null,
    vel: null,
    colors: null,
    clouds: [],
    grid: GRID_SIZE,
    // The renderer reads the most recent deposition after the compute pass.
    get gasFlow() {
      return gasGrids[1 - flip];
    },
    get gasDensityScale() {
      return 1 / (gasScale * ((2 * BOX) / GRID_SIZE) ** 3);
    },
    // how much the grid smooths gravity (see galaxies.js)
    softening: (0.84 * 2 * BOX) / GRID_SIZE,
  };
  let diagnose;
  let lastDt = 0;
  sim.diagnostics = () => {
    diagnose ??= makeDiagnostics(device, common, phi);
    return diagnose(sim, fresh ? 0 : lastDt, totalMass);
  };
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
    new Float32Array(data, 4, 6).set([
      dt,
      kick,
      totalMass,
      time,
      gasScale,
      sim.feedback,
    ]);
    device.queue.writeBuffer(buf, 0, data);
  };
  // kick and drift, then gravity for the next kick: one step
  const step = (pass, index = 0) => {
    const particles = Math.ceil(sim.count / 256);
    const drift = (groups.drift[index] ??= [0, 1].map((f) =>
      group(pipes.drift, [
        stepParams[index],
        sim.pos,
        sim.vel,
        sim.acc,
        sim.colors,
        rho,
        gasGrids[f],
        gasGrids[1 - f],
        force,
      ]),
    ));
    if (sim.clouds.length) {
      const heat = (groups.heat[index] ??= pipes.heat.map((pipe) =>
        group(pipe, [stepParams[index], sim.pos, sim.colors, sim.acc, force]),
      ));
      for (let k = 0; k < 2; k++) run(pass, pipes.heat[k], heat[k], particles);
    }
    run(pass, pipes.drift, drift[flip], particles);
    run(pass, pipes.clear, groups.clear[flip], particles);
    flip = 1 - flip;
    for (const [pipe, g, size] of transforms) run(pass, pipe, g, ...size);
    run(pass, pipes.force, forceGroup, ...gridDispatch);
    run(pass, pipes.pull, groups.pull, particles);
  };

  // all the particles: pos, vel and colors as galaxies.js makes them, and
  // each one's mass. `cores` lists [first, count] of each galaxy's bulge.
  sim.setParticles = (pos, vel, colors, mass, cores, associations) => {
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
    sim.associationCount = (associations?.length ?? 0) / 2;
    sim.associations = sim.associationCount ? make(associations) : null;
    if (sim.associations) owned.push(sim.associations);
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
      heat: [],
      drift: [],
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

  /*
  The pull on every particle where it is now, worked out by a step of no
  time, and the velocities as the GPU holds them. The next step still
  starts fresh, now with this pull for its half kick.
  */
  sim.pullNow = async () => {
    const encoder = device.createCommandEncoder();
    sim.step(encoder, {steps: 1, dt: 0, time: 0});
    device.queue.submit([encoder.finish()]);
    fresh = true;
    return {acc: await sim.read('acc'), vel: await sim.read('vel')};
  };
  sim.setVelocities = (vel) => {
    device.queue.writeBuffer(sim.vel, 0, vel);
    // Rebuild the flow from the balanced velocities before any collisions.
    if (sim.clouds.length) {
      const encoder = device.createCommandEncoder();
      sim.step(encoder, {steps: 1, dt: 0, time: 0});
      device.queue.submit([encoder.finish()]);
    }
    fresh = true;
  };

  // `steps` steps of dt, starting at `time`
  sim.step = (encoder, {steps, dt, time}) => {
    const pass = encoder.beginComputePass();
    for (let s = 0; s < steps; s++) {
      const buf = (stepParams[s] ??= uniform(32));
      // Velocities sit half a step behind, so a change of step length
      // kicks by the mean of the old and new steps.
      const kick = fresh
        ? 0.5
        : dt > 0 && lastDt > 0
          ? (lastDt + dt) / (2 * dt)
          : 1;
      writeParams(buf, dt, kick, time + (s + 1) * dt);
      step(pass, s);
      // Light up immediately at the end of the conversion step. The next
      // kick then sees the same stars however steps are grouped into frames.
      if (dt > 0)
        run(pass, pipes.birth, groups.birth, Math.ceil(sim.count / 256));
      lastDt = dt;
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

  // milliseconds each pass of the grid takes, for checks
  sim.timeGrid = async (reps = 20) => {
    const names = ['density x', 'y', 'solve z', 'y back', 'x back'];
    const passes = [
      ...transforms.map(([pipe, g, size], k) => [
        names[k],
        () => [pipe, g],
        size,
      ]),
      ['force', () => [pipes.force, forceGroup], gridDispatch],
    ];
    const out = {};
    for (const [name, get, size] of passes) {
      const time = async () => {
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        for (let r = 0; r < reps; r++) run(pass, ...get(), ...size);
        pass.end();
        const t0 = performance.now();
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
        return performance.now() - t0;
      };
      // the quickest of a few tries, as other work on the GPU adds noise
      let best = Infinity;
      for (let k = 0; k < 4; k++) best = Math.min(best, await time());
      out[name] = +(best / reps).toFixed(2);
    }
    return out;
  };

  // frees its GPU memory (the 256³ grid's buffers take about 0.9 GB)
  sim.destroy = () => {
    for (const b of owned) b.destroy();
    for (const b of [rho, grid, solved, phi, force, ...gasGrids, ...stepParams])
      b.destroy();
    sim.pos = null;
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
