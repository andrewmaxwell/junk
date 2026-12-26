/*
Particle life on the GPU. Each step:

1. clearCells, count: every particle finds its grid cell (cells are at least
   `radius` wide, so everything in reach is in its own cell or the 8 around
   it) and takes the next slot in that cell with an atomic add.
2. prefixSum: turns the per-cell counts into where each cell starts.
3. scatter: copies every particle into its cell's run, so each cell's
   particles sit next to each other in `sorted`.
4. interact: each particle reads its 3x3 block of cells, adds up the forces,
   moves, and writes itself back to `particles`, in sorted order, which keeps
   neighbors close in memory for the next step.
   In a world of cells it's steer instead, which follows a different rule.

The world is a quilt of patches, each with its own law (see laws.js). A pair of
particles follows the law at the point halfway between them, so both of them
feel the same one, and near a border the two sides' laws are blended.

The world wraps around, so the cells next to an edge cell include the ones on
the far side, and distances take the shortest way, which may cross an edge.
*/

import {numPatches, side} from './laws.js';

const code = /* wgsl */ `
struct Params {
  size: vec2f,
  radius: f32,
  force: f32,
  friction: f32,
  repulsion: f32,
  numParticles: u32,
  numColors: u32,
  cols: u32,
  rows: u32,
  numCells: u32,
  // what the pointer is doing: 0 nothing, 1 stir, 2 pull, 3 push, 4 paint,
  // 5 squeeze
  tool: u32,
  pointer: vec2f,
  pointerVel: vec2f,
  brushRadius: f32,
  strength: f32,
  paintColor: u32,
  // everyone pushes everyone away inside this fraction of radius
  core: f32,
  // the particles to hand over to creature.js
  focusRadius: f32,
  focus: vec2f,
}

const side = ${side}u;
// room for one law: 16 x 16 colors
const lawSize = 256u;

@group(0) @binding(0) var<uniform> params: Params;
// x = attraction, y = reach as a fraction of radius, for
// [patch * lawSize + my color * numColors + their color]
@group(0) @binding(1) var<storage, read> laws: array<vec2f>;
// xy = position, zw = velocity
@group(0) @binding(2) var<storage, read_write> particles: array<vec4f>;
// the low 4 bits are the color, the rest how crowded it is (see crowdOf)
@group(0) @binding(3) var<storage, read_write> colors: array<u32>;
@group(0) @binding(4) var<storage, read_write> sorted: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> sortedColors: array<u32>;
@group(0) @binding(6) var<storage, read_write> cellCount: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> cellStart: array<u32>;
// x = cell, y = slot within the cell
@group(0) @binding(8) var<storage, read_write> cellSlot: array<vec2u>;
struct Caught {
  // relative to params.focus
  offset: vec2f,
  velocity: vec2f,
  color: u32,
  crowd: f32,
}
struct Net {
  count: atomic<u32>,
  caught: array<Caught>,
}
@group(0) @binding(9) var<storage, read_write> net: Net;
// see measure
struct Stats {
  speed: f32,
  together: f32,
  squares: f32,
  count: f32,
  cells: f32,
  // the cell moving together the fastest, and how fast
  col: f32,
  row: f32,
  moving: f32,
}
@group(0) @binding(10) var<storage, read_write> stats: array<Stats>;

// how many neighbors a particle has, weighted by how close they are, as a
// multiple of what it would have if they were spread evenly
fn crowdOf(color: u32) -> f32 {
  return f32(color >> 4u) / 1024.0;
}

fn cellOf(p: vec2f) -> vec2u {
  let grid = vec2u(params.cols, params.rows);
  return min(vec2u(p / params.size * vec2f(grid)), grid - 1u);
}

@compute @workgroup_size(256)
fn clearCells(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < params.numCells) {
    atomicStore(&cellCount[id.x], 0u);
  }
}

@compute @workgroup_size(256)
fn count(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.numParticles) {
    return;
  }
  let c = cellOf(particles[i].xy);
  let cell = c.y * params.cols + c.x;
  cellSlot[i] = vec2u(cell, atomicAdd(&cellCount[cell], 1u));
}

var<workgroup> sums: array<u32, 256>;

// One workgroup: each thread totals a run of cells, the totals are scanned in
// shared memory, then each thread writes out its run's starts.
@compute @workgroup_size(256)
fn prefixSum(@builtin(local_invocation_id) lid: vec3u) {
  let n = params.numCells;
  let per = (n + 255u) / 256u;
  let start = min(lid.x * per, n);
  let end = min(start + per, n);
  var total = 0u;
  for (var c = start; c < end; c++) {
    total += atomicLoad(&cellCount[c]);
  }
  sums[lid.x] = total;
  workgroupBarrier();
  for (var offset = 1u; offset < 256u; offset *= 2u) {
    var add = 0u;
    if (lid.x >= offset) {
      add = sums[lid.x - offset];
    }
    workgroupBarrier();
    sums[lid.x] += add;
    workgroupBarrier();
  }
  var run = sums[lid.x] - total;
  for (var c = start; c < end; c++) {
    cellStart[c] = run;
    run += atomicLoad(&cellCount[c]);
  }
  if (lid.x == 255u) {
    cellStart[n] = sums[255];
  }
}

@compute @workgroup_size(256)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.numParticles) {
    return;
  }
  let cs = cellSlot[i];
  let j = cellStart[cs.x] + cs.y;
  sorted[j] = particles[i];
  sortedColors[j] = colors[i];
}

// attraction and reach
fn lawIn(patchId: u32, mine: u32, theirs: u32) -> vec2f {
  return laws[patchId * lawSize + mine * params.numColors + theirs];
}

// half the width of the seam between patches, in patches
fn seam() -> f32 {
  return params.radius * f32(side) / params.size.x;
}

// the law at a point, which may be a little outside the world
fn lawAt(p: vec2f, mine: u32, theirs: u32) -> vec2f {
  let g = p / params.size * f32(side) - 0.5;
  let corner = floor(g);
  let t = smoothstep(vec2f(0.5 - seam()), vec2f(0.5 + seam()), g - corner);
  let a = vec2u(vec2i(corner) + i32(side)) % side;
  let b = (a + 1u) % side;
  return mix(
    mix(lawIn(a.y * side + a.x, mine, theirs), lawIn(a.y * side + b.x, mine, theirs), t.x),
    mix(lawIn(b.y * side + a.x, mine, theirs), lawIn(b.y * side + b.x, mine, theirs), t.x),
    t.y,
  );
}

struct Touched {
  push: vec2f,
  color: u32,
}

// what the pointer does to a particle
fn touch(pos: vec2f, vel: vec2f, color: u32) -> Touched {
  var out = Touched(vec2f(0.0), color);
  if (params.tool == 0u) {
    return out;
  }
  var d = pos - params.pointer;
  d -= params.size * round(d / params.size);
  let dist = length(d);
  if (dist >= params.brushRadius) {
    return out;
  }
  let falloff = 1.0 - dist / params.brushRadius;
  let away = d / max(dist, 1e-3);
  // scaled by radius, like everything else that moves
  let push = params.strength * falloff * params.radius * 0.01;
  switch params.tool {
    case 1u: {
      out.push = (params.pointerVel - vel) * min(1.0, params.strength * falloff);
    }
    case 2u: {
      out.push = -away * push;
    }
    case 3u: {
      out.push = away * push;
    }
    case 4u: {
      out.color = params.paintColor;
    }
    case 5u: {
      // everything under the brush, this much closer to the middle of it
      out.push = -d * params.strength;
    }
    default: {}
  }
  return out;
}

// How crowded particle i is now, if near is the number of neighbors, weighted
// by how close they are. It's averaged over about 10 steps, so that lights
// don't flicker.
fn crowdAfter(i: u32, near: f32) -> f32 {
  // spread evenly, near would be the density times pi / 3
  let even = f32(params.numParticles) * params.radius * params.radius / (params.size.x * params.size.y) * 1.0472;
  return mix(crowdOf(sortedColors[i]), near / even, 0.1);
}

@compute @workgroup_size(256)
fn interact(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.numParticles) {
    return;
  }
  let me = sorted[i];
  let pos = me.xy;
  let mine = sortedColors[i] & 15u;
  let c = vec2i(cellOf(pos));
  let grid = vec2i(i32(params.cols), i32(params.rows));
  let r2 = params.radius * params.radius;
  let core = params.core * params.radius;

  // away from seams, every pair this one is in follows the same law
  let g = pos / params.size * f32(side);
  let toEdge = min(fract(g), 1.0 - fract(g));
  let nearSeam = min(toEdge.x, toEdge.y) < 1.5 * seam();
  let at = min(vec2u(g), vec2u(side - 1u));
  let home = at.y * side + at.x;

  var pull = vec2f(0.0);
  var near = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      // past an edge, the cells come from the other side of the world
      let there = c + vec2i(dx, dy);
      let around = vec2i(there >= grid) - vec2i(there < vec2i(0));
      let wrapped = vec2u(there - around * grid);
      let cell = wrapped.y * params.cols + wrapped.x;
      let toMe = vec2f(around) * params.size - pos;
      let end = cellStart[cell + 1u];
      for (var n = cellStart[cell]; n < end; n++) {
        let d = sorted[n].xy + toMe;
        let dist2 = dot(d, d);
        if (n == i || dist2 >= r2 || dist2 == 0.0) {
          continue;
        }
        let dist = sqrt(dist2);
        near += 1.0 - dist / params.radius;
        var f: f32;
        if (dist < core) {
          // the same for every pair, and growing without bound as particles
          // get closer (up to a cap), so however many pull a blob together,
          // packing it tighter always costs more than they can pay
          f = params.repulsion * (1.0 - core / max(dist, core * 0.25));
        } else {
          let theirs = sortedColors[n] & 15u;
          var rule: vec2f;
          if (nearSeam) {
            rule = lawAt(pos + d * 0.5, mine, theirs);
          } else {
            rule = lawIn(home, mine, theirs);
          }
          let reach = params.radius * rule.y;
          if (dist >= reach) {
            continue;
          }
          // the pair's attraction, strongest halfway out from the core
          let x = (dist - core) / (reach - core);
          f = rule.x * (1.0 - abs(2.0 * x - 1.0));
        }
        pull += f * d / dist;
      }
    }
  }

  // scaled by radius, so the motion looks the same at any scale
  var vel = me.zw * params.friction + pull * params.force * params.radius;
  let touched = touch(pos, vel, mine);
  vel += touched.push;

  var next = pos + vel;
  next -= params.size * floor(next / params.size);
  particles[i] = vec4f(next, vel);
  colors[i] = touched.color | (u32(crowdAfter(i, near) * 1024.0) << 4u);
}

/*
The rule for worlds of cells, after Schmickl, Stefanec and Crailsheim's
"primordial particle system" (2016). Every particle always moves at the same
speed, and nothing pushes or pulls it. Each step it turns around, and then
turns a little more for each neighbor, left or right depending on which side has
more of them. In theirs that's 17 degrees for every neighbor. Here it depends on both colors:
17 degrees x (1 + attraction), for neighbors within the pair's reach.
*/
const stride = 0.134;
const halfTurn = 3.14159265;
const turnPerNeighbor = 0.29670597;

@compute @workgroup_size(256)
fn steer(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.numParticles) {
    return;
  }
  let me = sorted[i];
  let pos = me.xy;
  let mine = sortedColors[i] & 15u;
  let heading = normalize(me.zw);
  let c = vec2i(cellOf(pos));
  let grid = vec2i(i32(params.cols), i32(params.rows));
  let r2 = params.radius * params.radius;

  // these are the laws where this particle is, not halfway to its neighbor,
  // because neighbors don't have to agree on anything
  var rules: array<vec2f, 16>;
  for (var k = 0u; k < params.numColors; k++) {
    rules[k] = lawAt(pos, mine, k);
  }

  var near = 0.0;
  // neighbors on one side minus those on the other
  var lean = 0;
  var turn = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let there = c + vec2i(dx, dy);
      let around = vec2i(there >= grid) - vec2i(there < vec2i(0));
      let wrapped = vec2u(there - around * grid);
      let cell = wrapped.y * params.cols + wrapped.x;
      let toMe = vec2f(around) * params.size - pos;
      let end = cellStart[cell + 1u];
      for (var n = cellStart[cell]; n < end; n++) {
        let d = sorted[n].xy + toMe;
        let dist2 = dot(d, d);
        if (n == i || dist2 >= r2) {
          continue;
        }
        near += 1.0 - sqrt(dist2 / r2);
        let rule = rules[sortedColors[n] & 15u];
        if (dist2 < r2 * rule.y * rule.y) {
          lean += select(-1, 1, heading.x * d.y > heading.y * d.x);
          turn += turnPerNeighbor * (1.0 + rule.x);
        }
      }
    }
  }

  let angle = halfTurn + turn * f32(sign(lean));
  let vel = stride * params.radius * vec2f(
    heading.x * cos(angle) - heading.y * sin(angle),
    heading.x * sin(angle) + heading.y * cos(angle),
  );
  // carried along by the pointer, but still walking
  let touched = touch(pos, vec2f(0.0), mine);
  var next = pos + vel + touched.push;
  next -= params.size * floor(next / params.size);
  particles[i] = vec4f(next, vel);
  colors[i] = touched.color | (u32(crowdAfter(i, near) * 1024.0) << 4u);
}

// Hands over the particles near params.focus.
@compute @workgroup_size(256)
fn catchNear(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.numParticles) {
    return;
  }
  var d = particles[i].xy - params.focus;
  d -= params.size * round(d / params.size);
  if (dot(d, d) < params.focusRadius * params.focusRadius) {
    let k = atomicAdd(&net.count, 1u);
    if (k < arrayLength(&net.caught)) {
      net.caught[k] = Caught(d, particles[i].zw, colors[i] & 15u, crowdOf(colors[i]));
    }
  }
}

var<workgroup> statSums: array<vec4f, 256>;
var<workgroup> bestCells: array<vec2f, 256>;

// One workgroup per patch sums up how alive it looks, cell by cell, from the
// last step (particles are still in the cells' runs, though they've just
// moved): the particles' speeds, how fast each cell's particles are moving
// together (a creature swimming, rather than particles jiggling in place),
// and the sum of each cell's count squared (how clumped they are). It also
// finds the cell moving together the fastest. Cells near seams don't count.
@compute @workgroup_size(256)
fn measure(
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(workgroup_id) group: vec3u,
) {
  let grid = vec2u(params.cols, params.rows);
  let at = vec2u(group.x % side, group.x / side);
  let first = at * grid / side + 2u;
  let inside = max((at + 1u) * grid / side, first + 3u) - 2u - first;
  let numInside = inside.x * inside.y;
  var sum = vec4f(0.0);
  var best = vec2f(-1.0, 0.0);
  for (var k = lid.x; k < numInside; k += 256u) {
    let c = min(first + vec2u(k % inside.x, k / inside.x), grid - 1u);
    let cell = c.y * params.cols + c.x;
    let start = cellStart[cell];
    let end = cellStart[cell + 1u];
    var together = vec2f(0.0);
    for (var n = start; n < end; n++) {
      let v = particles[n].zw;
      together += v;
      sum.x += length(v);
    }
    let moving = length(together);
    let count = f32(end - start);
    sum += vec4f(0.0, moving, count * count, count);
    if (moving > best.x) {
      best = vec2f(moving, f32(cell));
    }
  }
  statSums[lid.x] = sum;
  bestCells[lid.x] = best;
  workgroupBarrier();
  for (var s = 128u; s > 0u; s >>= 1u) {
    if (lid.x < s) {
      statSums[lid.x] += statSums[lid.x + s];
      if (bestCells[lid.x + s].x > bestCells[lid.x].x) {
        bestCells[lid.x] = bestCells[lid.x + s];
      }
    }
    workgroupBarrier();
  }
  if (lid.x == 0u) {
    let total = statSums[0];
    let b = u32(bestCells[0].y);
    stats[group.x] = Stats(
      total.x, total.y, total.z, total.w,
      f32(numInside),
      f32(b % params.cols), f32(b / params.cols),
      bestCells[0].x,
    );
  }
}
`;

const entryPoints = [
  'clearCells',
  'count',
  'prefixSum',
  'scatter',
  'interact',
  'steer',
  'catchNear',
  'measure',
];

// the most particles catchNear hands over, and bytes for each
const maxCaught = 4096;
const caughtBytes = 24;

export const makeSim = (device) => {
  const module = device.createShaderModule({label: 'sim', code});
  const pipelines = Object.fromEntries(
    entryPoints.map((entryPoint) => [
      entryPoint,
      device.createComputePipeline({
        layout: 'auto',
        compute: {module, entryPoint},
      }),
    ]),
  );

  const paramsBuffer = device.createBuffer({
    size: 96,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const storage = (size) =>
    device.createBuffer({
      size: Math.max(16, size),
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_DST |
        GPUBufferUsage.COPY_SRC,
    });
  const readable = (size) =>
    device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
  const lawsBuffer = storage(numPatches * 256 * 8);
  const net = storage(8 + maxCaught * caughtBytes);
  const netRead = readable(net.size);
  const stats = storage(numPatches * 32);
  const statsRead = readable(stats.size);

  let numParticles = 0;
  let worldSize = [1, 1];
  let cols = 0;
  let rows = 0;
  let particles, colors, sorted, sortedColors, cellSlot, cellCount, cellStart;
  let bindGroups;

  // 'auto' layouts only include the bindings each entry point uses, so each
  // pipeline gets its own bind group holding just those.
  const used = {
    clearCells: [0, 6],
    count: [0, 2, 6, 8],
    prefixSum: [0, 6, 7],
    scatter: [0, 2, 3, 4, 5, 7, 8],
    interact: [0, 1, 2, 3, 4, 5, 7],
    steer: [0, 1, 2, 3, 4, 5, 7],
    catchNear: [0, 2, 3, 9],
    measure: [0, 2, 7, 10],
  };
  const makeBindGroups = () => {
    const buffers = [
      paramsBuffer,
      lawsBuffer,
      particles,
      colors,
      sorted,
      sortedColors,
      cellCount,
      cellStart,
      cellSlot,
      net,
      stats,
    ];
    bindGroups = Object.fromEntries(
      entryPoints.map((name) => [
        name,
        device.createBindGroup({
          layout: pipelines[name].getBindGroupLayout(0),
          entries: used[name].map((binding) => ({
            binding,
            resource: {buffer: buffers[binding]},
          })),
        }),
      ]),
    );
  };

  /** Starts over with these particles: xy = position, zw = velocity. */
  const setParticles = (data, colorData) => {
    numParticles = colorData.length;
    for (const b of [particles, colors, sorted, sortedColors, cellSlot]) {
      b?.destroy();
    }
    particles = storage(numParticles * 16);
    sorted = storage(numParticles * 16);
    colors = storage(numParticles * 4);
    sortedColors = storage(numParticles * 4);
    cellSlot = storage(numParticles * 8);
    device.queue.writeBuffer(particles, 0, data);
    device.queue.writeBuffer(colors, 0, colorData);
    if (cellCount) makeBindGroups();
  };

  /** Cells are at least `radius` wide, and there are at least 3 each way. */
  const setGrid = (width, height, radius) => {
    worldSize = [width, height];
    const nextCols = Math.max(3, Math.floor(width / radius));
    const nextRows = Math.max(3, Math.floor(height / radius));
    if (nextCols === cols && nextRows === rows) return;
    cols = nextCols;
    rows = nextRows;
    cellCount?.destroy();
    cellStart?.destroy();
    cellCount = storage(cols * rows * 4);
    cellStart = storage((cols * rows + 1) * 4);
    if (particles) makeBindGroups();
  };

  /** law: {a, r}, each numColors x numColors, row = my color. */
  const setLaw = (patch, {a, r}) => {
    const data = new Float32Array(a.length * 2);
    a.forEach((v, i) => data.set([v, r[i]], i * 2));
    device.queue.writeBuffer(lawsBuffer, patch * 256 * 8, data);
  };

  /**
   * p: the settings, plus `turning` for the rule that makes cells (see steer),
   * `tool` (0-5, see Params), `pointer` and
   * `pointerVel` in world units, `focus` ([x, y]) to catch the particles
   * within `focusRadius` of there (see readCaught), and `measure` to measure
   * how alive each patch is after the last step (see readStats).
   */
  const step = (encoder, steps, p) => {
    const data = new ArrayBuffer(96);
    const f = new Float32Array(data);
    const u = new Uint32Array(data);
    f.set([p.width, p.height, p.radius, p.force, p.friction, p.repulsion]);
    u.set([numParticles, p.numColors, cols, rows, cols * rows, p.tool], 6);
    f.set([...p.pointer, ...p.pointerVel, p.brushRadius, p.strength], 12);
    u[18] = p.paintColor;
    f[19] = p.core;
    if (p.focus) {
      f[20] = p.focusRadius;
      f.set(p.focus, 22);
    }
    device.queue.writeBuffer(paramsBuffer, 0, data);
    if (p.focus) device.queue.writeBuffer(net, 0, new Uint32Array(1));

    const pass = encoder.beginComputePass();
    const run = (name, groups) => {
      pass.setPipeline(pipelines[name]);
      pass.setBindGroup(0, bindGroups[name]);
      pass.dispatchWorkgroups(groups);
    };
    const particleGroups = Math.ceil(numParticles / 256);
    for (let s = 0; s < steps; s++) {
      run('clearCells', Math.ceil((cols * rows) / 256));
      run('count', particleGroups);
      run('prefixSum', 1);
      run('scatter', particleGroups);
      run(p.turning ? 'steer' : 'interact', particleGroups);
    }
    if (p.focus) run('catchNear', particleGroups);
    if (p.measure) run('measure', numPatches);
    pass.end();
    if (p.focus) encoder.copyBufferToBuffer(net, 0, netRead, 0, net.size);
    if (p.measure) {
      encoder.copyBufferToBuffer(stats, 0, statsRead, 0, stats.size);
    }
  };

  const read = async (buffer) => {
    await buffer.mapAsync(GPUMapMode.READ);
    const data = buffer.getMappedRange().slice(0);
    buffer.unmap();
    return data;
  };

  /**
   * Call after submitting a step with `measure`. Resolves to how alive each
   * patch is: `speed`, the particles' average speed in radii per step,
   * `together`, the part of that which is whole cells moving together (0 to
   * 1), `clumping`, how many more neighbors each particle has than if they
   * were spread evenly at random (1), `liveliest`, the middle of the cell
   * moving together the fastest, and `moving`, how much it is.
   */
  const readStats = async (radius) => {
    const data = new Float32Array(await read(statsRead));
    return Array.from({length: numPatches}, (_, i) => {
      const [speed, together, squares, count, cells, col, row, moving] =
        data.subarray(i * 8, i * 8 + 8);
      return {
        speed: count ? speed / count / radius : 0,
        together: speed ? together / speed : 0,
        // for counts scattered at random, the average of count^2 / count is
        // the count per cell + 1
        clumping: count ? squares / count / (count / cells + 1) : 0,
        liveliest: [
          ((col + 0.5) / cols) * worldSize[0],
          ((row + 0.5) / rows) * worldSize[1],
        ],
        moving,
      };
    });
  };

  /**
   * Call after submitting a step with `focus`. Resolves to the particles that
   * were near it, in the form findCreature takes.
   */
  const readCaught = async (radius) => {
    const data = await read(netRead);
    const count = Math.min(maxCaught, new Uint32Array(data, 0, 1)[0]);
    const f = new Float32Array(data, 8);
    const u = new Uint32Array(data, 8);
    return Array.from({length: count}, (_, i) => ({
      x: f[i * 6] / radius,
      y: f[i * 6 + 1] / radius,
      vx: f[i * 6 + 2],
      vy: f[i * 6 + 3],
      color: u[i * 6 + 4],
      crowd: f[i * 6 + 5],
    }));
  };

  return {
    setParticles,
    setGrid,
    setLaw,
    step,
    readCaught,
    readStats,
    get particles() {
      return particles;
    },
    get colors() {
      return colors;
    },
    get numParticles() {
      return numParticles;
    },
  };
};
