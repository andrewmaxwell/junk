// One partial sum per 256 particles. Read back only those sums, on demand.
// The gravity solver's potential has zero spatial mean (periodic box).
export const makeDiagnostics = (device, common, phi) => {
  const code = /* wgsl */ `${common}
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read> acc: array<vec4f>;
@group(0) @binding(4) var<storage, read> colors: array<u32>;
@group(0) @binding(5) var<storage, read> phi: array<f32>;
struct Sum { momentum: vec4f, spin: vec4f, energy: vec4f, gas: vec4f }
@group(0) @binding(6) var<storage, read_write> sums: array<Sum>;
var<workgroup> partial: array<Sum, 256>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) j: u32) {
  let i = id.x;
  var s: Sum;
  if (i < P.count && acc[i].w > 0.0) {
    let m = acc[i].w;
    let p = pos[i].xyz;
    // Center leapfrog velocities at the position time for diagnostics.
    let v = vel[i].xyz + 0.5 * P.dt * acc[i].xyz;
    let l = cross(p,v);
    s.momentum = m * vec4f(v, length(v));
    s.spin = m * vec4f(l, length(l));
    var potential = 0.0;
    if (inBox(p)) {
      let n = near(p);
      for (var k=0; k<8; k++) {
        let o = corner(k);
        let c = n.c + o;
        potential += phi[cell(c.x,c.y,c.z)] * share(n,o);
      }
      // the background sea sim.js takes out: (2π/3) m m' / L³ × |x - x'|²
      // for each pair, which with the center of mass at the origin is this,
      // halved below like the rest
      potential -= BACKGROUND * P.totalMass * dot(p,p);
    }
    s.energy = m * vec4f(0.5*dot(v,v),0.5*potential,1.0,select(1.0,0.0,inBox(p)));
    if (colors[i] >> 24u == CLOUD) {
      let u = pos[i].w;
      s.gas = m * vec4f(1.0,u,select(0.0,1.0,u>0.002),l.z);
    }
  }
  partial[j] = s;
  for (var stride=128u; stride>0u; stride >>= 1u) {
    workgroupBarrier();
    if (j < stride) {
      let b = partial[j+stride];
      partial[j].momentum += b.momentum;
      partial[j].spin += b.spin;
      partial[j].energy += b.energy;
      partial[j].gas += b.gas;
    }
  }
  if (j == 0u) { sums[i/256u] = partial[0]; }
}`;
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: {module: device.createShaderModule({code}), entryPoint: 'main'},
  });
  return async (sim, dt, totalMass) => {
    const count = Math.ceil(sim.count / 256);
    const size = count * 64;
    const params = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const sums = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const result = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    try {
      const data = new Float32Array(8);
      new Uint32Array(data.buffer)[0] = sim.count;
      data[1] = dt;
      data[3] = totalMass;
      device.queue.writeBuffer(params, 0, data);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            params,
            sim.pos,
            sim.vel,
            sim.acc,
            sim.colors,
            phi,
            sums,
          ].map((buffer, binding) => ({binding, resource: {buffer}})),
        }),
      );
      pass.dispatchWorkgroups(count);
      pass.end();
      encoder.copyBufferToBuffer(sums, 0, result, 0, size);
      device.queue.submit([encoder.finish()]);
      await result.mapAsync(GPUMapMode.READ);
      const a = Array(16).fill(0);
      new Float32Array(result.getMappedRange()).forEach(
        (x, i) => (a[i % 16] += x),
      );
      if (!a.every(Number.isFinite))
        throw new Error('Non-finite particle diagnostics');
      return {
        momentum: a.slice(0, 3),
        momentumScale: a[3],
        angularMomentum: a.slice(4, 7),
        angularScale: a[7],
        kinetic: a[8],
        potential: a[9],
        mass: a[10],
        outsideMass: a[11],
        gasMass: a[12],
        thermal: a[13],
        hotMass: a[14],
        gasSpinZ: a[15],
        energy: a[8] + a[9] + a[13],
      };
    } finally {
      for (const b of [params, sums, result]) b.destroy();
    }
  };
};

export const driftSince = (start, end) => {
  const change = (key, scale) =>
    Math.hypot(...end[key].map((x, i) => x - start[key][i])) /
    Math.max(scale, 1e-12);
  return {
    mass: (end.mass - start.mass) / start.mass,
    momentum: change('momentum', start.momentumScale),
    angularMomentum: change('angularMomentum', start.angularScale),
    energy:
      (end.energy - start.energy) / Math.max(Math.abs(start.energy), 1e-12),
    outside: end.outsideMass / end.mass,
  };
};
