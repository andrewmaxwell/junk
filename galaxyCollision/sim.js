/*
Moves every star with leapfrog through the gravity of all the galaxies. The
cores' positions at each step of the frame are worked out on the CPU first
(galaxies.js) and handed over as `path`, so each star runs all of the frame's
steps in one go without leaving the GPU.
*/
import {MAX_GALAXIES} from './galaxies.js';

export const MAX_STEPS = 32;

const code = /* wgsl */ `
struct Params {
  count: u32,
  steps: u32,
  numGalaxies: u32,
  dt: f32,
}

@group(0) @binding(0) var<uniform> P: Params;
// per galaxy: bulge mass, bulge a², halo mass, halo a²
@group(0) @binding(1) var<uniform> galaxies: array<vec4f, ${MAX_GALAXIES}>;
// where each core is at each step: path[step * ${MAX_GALAXIES} + galaxy]
@group(0) @binding(2) var<uniform> path: array<vec4f, ${(MAX_STEPS + 1) * MAX_GALAXIES}>;
@group(0) @binding(3) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> vel: array<vec4f>;

fn accel(p: vec3f, step: u32) -> vec3f {
  var a = vec3f(0);
  for (var g = 0u; g < P.numGalaxies; g++) {
    let d = path[step * ${MAX_GALAXIES}u + g].xyz - p;
    let r2 = dot(d, d);
    let G = galaxies[g];
    let b = r2 + G.y;
    let h = r2 + G.w;
    a += d * (G.x / (b * sqrt(b)) + G.z / (h * sqrt(h)));
  }
  return a;
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.count) { return; }
  var p = pos[i].xyz;
  var v = vel[i].xyz;
  let half = 0.5 * P.dt;
  var a = accel(p, 0u);
  for (var s = 1u; s <= P.steps; s++) {
    v += a * half;
    p += v * P.dt;
    a = accel(p, s);
    v += a * half;
  }
  pos[i] = vec4f(p, pos[i].w);
  vel[i] = vec4f(v, 0);
}
`;

export const makeSim = (device) => {
  const module = device.createShaderModule({code});
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: {module, entryPoint: 'main'},
  });
  const paramBuf = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const galaxyBuf = device.createBuffer({
    size: MAX_GALAXIES * 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const pathBuf = device.createBuffer({
    size: (MAX_STEPS + 1) * MAX_GALAXIES * 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const sim = {count: 0, pos: null, vel: null, colors: null, bindGroup: null};

  // a few thousand stars copied back to the CPU now and then, for the camera
  // to frame them. Each galaxy's stars are made in random order, so a run of
  // them from the start of its range is a fair sample.
  const SAMPLE = 4096;
  const staging = device.createBuffer({
    size: SAMPLE * 16,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  let ranges = [];
  let reading = false;

  sim.sample = async () => {
    if (reading || !sim.pos) return null;
    reading = true;
    const encoder = device.createCommandEncoder();
    let at = 0;
    for (const [start, n] of ranges) {
      const take = Math.floor((SAMPLE * n) / sim.count);
      encoder.copyBufferToBuffer(
        sim.pos,
        start * 16,
        staging,
        at * 16,
        take * 16,
      );
      at += take;
    }
    device.queue.submit([encoder.finish()]);
    try {
      await staging.mapAsync(GPUMapMode.READ, 0, at * 16);
      return new Float32Array(staging.getMappedRange(0, at * 16).slice(0));
    } finally {
      staging.unmap();
      reading = false;
    }
  };

  // ranges: [first star, count] for each galaxy
  sim.setStars = (pos, vel, colors, galaxyRanges) => {
    ranges = galaxyRanges;
    for (const b of [sim.pos, sim.vel, sim.colors]) b?.destroy();
    const make = (data, usage) => {
      const buf = device.createBuffer({
        size: data.byteLength,
        usage: usage | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buf, 0, data);
      return buf;
    };
    sim.count = colors.length;
    sim.pos = make(pos, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    sim.vel = make(vel, GPUBufferUsage.STORAGE);
    sim.colors = make(colors, GPUBufferUsage.STORAGE);
    sim.bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [paramBuf, galaxyBuf, pathBuf, sim.pos, sim.vel].map(
        (buffer, binding) => ({binding, resource: {buffer}}),
      ),
    });
  };

  sim.step = (encoder, {steps, dt, numGalaxies, galaxies, path}) => {
    const params = new ArrayBuffer(16);
    new Uint32Array(params, 0, 3).set([sim.count, steps, numGalaxies]);
    new Float32Array(params, 12, 1)[0] = dt;
    device.queue.writeBuffer(paramBuf, 0, params);
    device.queue.writeBuffer(galaxyBuf, 0, galaxies);
    device.queue.writeBuffer(pathBuf, 0, path);
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, sim.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(sim.count / 256));
    pass.end();
  };

  return sim;
};
