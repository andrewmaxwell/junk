/*
Moves every star with leapfrog through the gravity of all the galaxies. The
cores' positions at each step of the frame are worked out on the CPU first
(galaxies.js) and handed over as `path`, so each star runs all of the frame's
steps in one go without leaving the GPU.

The gas clouds that young clusters form from move the same way, in a second
pass after the stars, so a star being born reads where its cloud was at the
start of the frame. Births happen at frame boundaries, which at most lag the
birth time by MAX_STEPS steps (14 million years).
*/
import {KIND, MAX_GALAXIES} from './galaxies.js';

export const MAX_STEPS = 32;

const code = /* wgsl */ `
struct Params {
  count: u32,
  steps: u32,
  numGalaxies: u32,
  dt: f32,
  // at the start of the frame
  time: f32,
}

@group(0) @binding(0) var<uniform> P: Params;
// per galaxy: bulge mass, bulge a², halo mass, halo a²
@group(0) @binding(1) var<uniform> galaxies: array<vec4f, ${MAX_GALAXIES}>;
// where each core is at each step: path[step * ${MAX_GALAXIES} + galaxy]
@group(0) @binding(2) var<uniform> path: array<vec4f, ${(MAX_STEPS + 1) * MAX_GALAXIES}>;
@group(0) @binding(3) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> colors: array<u32>;
@group(0) @binding(6) var<storage, read> cloudPos: array<vec4f>;
@group(0) @binding(7) var<storage, read> cloudVel: array<vec4f>;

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
  let color = colors[i];
  let kind = color >> 24u;
  if (kind == ${KIND.unbornYoung}u || kind == ${KIND.unbornNebula}u) {
    // still waiting; its birth time is in pos.w
    if (P.time < pos[i].w) { return; }
    // born: its offset and velocity were kept relative to its cloud
    let cloud = u32(vel[i].w);
    p += cloudPos[cloud].xyz;
    v += cloudVel[cloud].xyz;
    colors[i] = (color & 0xffffffu) | ((kind - 2u) << 24u);
  }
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
  const params = [0, 1].map(() =>
    device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
  );
  const galaxyBuf = device.createBuffer({
    size: MAX_GALAXIES * 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const pathBuf = device.createBuffer({
    size: (MAX_STEPS + 1) * MAX_GALAXIES * 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const make = (data) => {
    const buf = device.createBuffer({
      size: Math.max(16, data.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buf, 0, data);
    return buf;
  };
  // stand-ins for the clouds' own pass, which has no clouds to read
  const none = make(new Float32Array(4));

  const sim = {count: 0, pos: null, vel: null, colors: null};
  let groups = [];
  let counts = [];
  let owned = [];

  sim.setStars = (pos, vel, colors, clouds) => {
    for (const b of owned) b.destroy();
    sim.count = colors.length;
    sim.pos = make(pos);
    sim.vel = make(vel);
    sim.colors = make(colors);
    const cloudPos = make(clouds.pos);
    const cloudVel = make(clouds.vel);
    const cloudKinds = make(
      new Uint32Array(clouds.pos.length / 4).fill(KIND.old << 24),
    );
    owned = [sim.pos, sim.vel, sim.colors, cloudPos, cloudVel, cloudKinds];
    counts = [sim.count, clouds.pos.length / 4];
    const group = (param, buffers) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [param, galaxyBuf, pathBuf, ...buffers].map(
          (buffer, binding) => ({binding, resource: {buffer}}),
        ),
      });
    groups = [
      group(params[0], [sim.pos, sim.vel, sim.colors, cloudPos, cloudVel]),
      group(params[1], [cloudPos, cloudVel, cloudKinds, none, none]),
    ];
  };

  sim.step = (encoder, {steps, dt, time, numGalaxies, galaxies, path}) => {
    device.queue.writeBuffer(galaxyBuf, 0, galaxies);
    device.queue.writeBuffer(pathBuf, 0, path);
    // the stars first, so those being born read their clouds before they move
    for (let k = 0; k < 2; k++) {
      const data = new ArrayBuffer(32);
      new Uint32Array(data, 0, 3).set([counts[k], steps, numGalaxies]);
      new Float32Array(data, 12, 2).set([dt, time]);
      device.queue.writeBuffer(params[k], 0, data);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, groups[k]);
      pass.dispatchWorkgroups(Math.ceil(counts[k] / 256));
      pass.end();
    }
  };

  return sim;
};
