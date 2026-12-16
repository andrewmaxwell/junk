// Projected adaptive KDE. One count map for stellar tracers and one for
// active clouds. Store sums, not averages, at successively larger scales.
// Fit a common kernel for sources in each occupied 4x4 pixel cell.
import {KIND} from './galaxies.js';

const levels = 7;
const tile = 4;
const countCode = /* wgsl */ `
@group(0) @binding(1) var<storage,read> pos: array<vec4f>;
@group(0) @binding(2) var<storage,read> colors: array<u32>;
struct Count {
  @builtin(position) position: vec4f,
  @location(0) value: vec2f,
}
@vertex fn project(@builtin(vertex_index) i: u32) -> Count {
  let kind = colors[i] >> 24u;
  let gas = kind == ${KIND.cloud}u;
  var out: Count;
  out.position = vec4f(2,2,2,1);
  if (!gas && kind != ${KIND.old}u && kind != ${KIND.young}u) { return out; }
  let clip = view.viewProj * vec4f(pos[i].xyz,1);
  if (clip.w < 0.05 || any(abs(clip.xy) > vec2f(clip.w))) { return out; }
  let pixel = (clip.xy / clip.w * vec2f(0.5,-0.5)+0.5)*view.pixels;
  let padded = ceil(view.pixels / ${tile * 2 ** (levels - 1)}.0)*${tile * 2 ** (levels - 1)}.0;
  out.position = vec4f((pixel/padded-0.5)*vec2f(2,-2),0,1);
  out.value = select(vec2f(1,0),vec2f(0,1),gas);
  return out;
}
@fragment fn count(in: Count) -> @location(0) vec2f { return in.value; }
`;

const estimateCode = /* wgsl */ `
@group(0) @binding(0) var counts: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
@fragment fn reduce(@builtin(position) p: vec4f) -> @location(0) vec2f {
  let uv = p.xy*2.0/vec2f(textureDimensions(counts));
  return min(vec2f(60000),4.0*textureSampleLevel(counts,linear,uv,0).xy);
}

// The four bilinear samples sum a sliding 2x2-cell square. Interpolate
// between enclosing areas for the target count. Empty space beyond the
// image contributes zero, including at the padded edges.
fn sampleCount(p: vec2f, l: f32, channel: u32) -> f32 {
  let size = vec2f(textureDimensions(counts,i32(l)));
  let edge = clamp(min(p+0.5,size+0.5-p),vec2f(0),vec2f(1));
  return textureSampleLevel(counts,linear,p/size,l)[channel]*edge.x*edge.y;
}

fn fit(center: vec2f, channel: u32, goal: f32) -> vec4f {
  var width = 1.0;
  var last = 0.0;
  var diameter = 1.0;
  var level = 0.0;
  for (var l=0; l<i32(textureNumLevels(counts)); l++) {
    let p = center/width;
    let n = sampleCount(p+vec2f(-0.5,-0.5),f32(l),channel)
          + sampleCount(p+vec2f( 0.5,-0.5),f32(l),channel)
          + sampleCount(p+vec2f(-0.5, 0.5),f32(l),channel)
          + sampleCount(p+vec2f( 0.5, 0.5),f32(l),channel);
    level = f32(l);
    diameter = 2.0*width;
    if (n >= goal) {
      let f = clamp((goal-last)/max(n-last,0.001),0.0,1.0);
      diameter *= sqrt(mix(select(0.25,0.0,l==0),1.0,f));
      break;
    }
    last = n;
    width *= 2.0;
  }

  // Centered covariance of the projected counts. Use a finer level than
  // the search to resolve narrow streams, with a taper at the window edge.
  let lod = max(0.0,level-1.0);
  let stepSize = exp2(lod);
  var total = 0.0;
  var first = vec2f(0);
  var second = vec3f(0);
  let extent = min(2,i32(textureNumLevels(counts)));
  for(var y=-extent;y<=extent;y++) {
    for(var x=-extent;x<=extent;x++) {
      let q = vec2f(f32(x),f32(y));
      let w = sampleCount(center/stepSize+q,lod,channel)*max(0.0,1.0-dot(q,q)/7.0);
      total += w;
      first += w*q;
      second += w*vec3f(q*q,q.x*q.y);
    }
  }
  let mean = first/max(total,1.0);
  let cov = second/max(total,1.0)-vec3f(mean*mean,mean.x*mean.y);
  let axis = vec2f(cov.x-cov.y,2.0*cov.z)/max(0.15,cov.x+cov.y);
  let shape = axis * (0.82*smoothstep(3.0,goal*0.65,total));
  // Equal area circle for the count square. Pixel units throughout.
  return vec4f(diameter*${tile / Math.sqrt(Math.PI)},shape,total);
}
struct Kernels { @location(0) stars: vec4f, @location(1) gas: vec4f }
@fragment fn estimate(@builtin(position) p: vec4f) -> Kernels {
  let n = textureLoad(counts,vec2i(p.xy),0).xy;
  var k: Kernels;
  if(n.x>0.0) {
    // The diffuse field averages populations of very different brightness.
    // A 40-tracer footprint leaves individual luminous samples visible well
    // into the disk. Reserve that scale for genuinely compact nuclei. Use
    // the neighborhood for the transition so random cell counts don't set
    // the bandwidth in the outskirts.
    // One 64 px square contains 256 count cells. Only trust a single
    // cell over that mean when it contains a compact concentration.
    let mean = sampleCount(p.xy/16.0,4.0,0u)/256.0;
    let local = max(mean,n.x*smoothstep(24.0,64.0,n.x));
    let sparse = 1.0-smoothstep(3.0,6.0,log2(1.0+local));
    let goal = 40.0+320.0*sparse;
    var stars = fit(p.xy,0u,goal);
    // Where both estimates agree, favor the less noisy radius predicted
    // by the 64 px mean. Keep local fits at edges and in narrow streams.
    let predicted = sqrt(goal/max(mean,0.001))*${tile / Math.sqrt(Math.PI)};
    let difference = abs(stars.x-predicted)/predicted;
    let stable = (1.0-smoothstep(0.10,0.35,difference))*smoothstep(1.0,4.0,mean);
    stars.x = mix(stars.x,predicted,0.85*stable);
    // Ignore weak alignments from random tracer positions.
    let shape = stars.yz*smoothstep(0.04,0.18,length(stars.yz));
    k.stars = vec4f(stars.x,shape,stars.w);
  }
  if(n.y>0.0) {
    // Nearby clouds share a lane direction over a wider neighborhood.
    // Traceless tensors can be blended without choosing an axis sign.
    let local = fit(p.xy,1u,12.0);
    let lane = fit(p.xy,1u,72.0);
    let coherence = smoothstep(0.10,0.37,length(lane.yz))*smoothstep(8.0,28.0,lane.w);
    let direction = mix(local.yz,lane.yz,0.74*coherence);
    k.gas = vec4f(local.x,direction,coherence);
  }
  return k;
}
`;

export const kernelCode = /* wgsl */ `
@group(0) @binding(10) var kernels: texture_2d<f32>;
fn kernelAt(clip: vec4f) -> vec4f {
  let pixel = (clip.xy/clip.w*vec2f(0.5,-0.5)+0.5)*view.pixels;
  let cell = vec2i(floor(pixel/${tile}.0));
  if(any(cell<vec2i(0)) || any(cell>=vec2i(textureDimensions(kernels)))) {return vec4f(0);}
  let k = textureLoad(kernels,cell,0);
  // The projected covariance is in raster coordinates. Flip xy for clip space.
  return vec4f(k.x,k.y,-k.z,k.w);
}
fn ellipse(q: vec2f, axis: vec2f) -> vec2f {
  let a = axis/max(1.0,length(axis)/0.55);
  let d = vec2f(a.x*q.x+a.y*q.y,a.y*q.x-a.x*q.y);
  return (q+d)*inverseSqrt(1.0-dot(a,a));
}
`;

export function makeReconstruction(device, viewCode, fullscreen, add, sampler) {
  const projection = device.createShaderModule({code: viewCode + countCode});
  const fit = device.createShaderModule({code: fullscreen + estimateCode});
  const project = device.createRenderPipeline({
    layout: 'auto',
    primitive: {topology: 'point-list'},
    vertex: {module: projection, entryPoint: 'project'},
    fragment: {
      module: projection,
      entryPoint: 'count',
      targets: [{format: 'rg16float', blend: add}],
    },
  });
  const pipeline = (entryPoint, targets) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: {module: fit, entryPoint: 'vs'},
      fragment: {module: fit, entryPoint, targets},
    });
  const reduce = pipeline('reduce', [{format: 'rg16float'}]);
  const estimate = pipeline('estimate', Array(2).fill({format: 'rgba16float'}));
  const inputs = (buffers) =>
    device.createBindGroup({
      layout: project.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({
        binding,
        resource: {buffer},
      })),
    });
  let counts, stars, gas, passes;
  function resize(width, height) {
    for (const tex of [counts, stars, gas]) tex?.destroy();
    const multiple = 2 ** (levels - 1);
    const size = [width, height].map(
      (n) => Math.ceil(n / (tile * multiple)) * multiple,
    );
    const texture = (format, mipLevelCount = 1) =>
      device.createTexture({
        format,
        size,
        mipLevelCount,
        usage:
          GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      });
    counts = texture('rg16float', levels);
    stars = texture('rgba16float');
    gas = texture('rgba16float');
    const mip = (baseMipLevel) =>
      counts.createView({baseMipLevel, mipLevelCount: 1});
    const group = (pipe, resource) =>
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          {binding: 0, resource},
          {binding: 1, resource: sampler},
        ],
      });
    passes = [[[mip(0)], project]];
    for (let l = 1; l < levels; l++)
      passes.push([[mip(l)], reduce, group(reduce, mip(l - 1))]);
    passes.push([
      [stars.createView(), gas.createView()],
      estimate,
      group(estimate, counts.createView()),
    ]);
    return [stars, gas].map((tex) => ({
      binding: 10,
      resource: tex.createView(),
    }));
  }
  function draw(encoder, particles, sim) {
    for (const [views, pipe, group] of passes) {
      const p = encoder.beginRenderPass({
        colorAttachments: views.map((view) => ({
          view,
          loadOp: 'clear',
          storeOp: 'store',
        })),
      });
      p.setPipeline(pipe);
      p.setBindGroup(0, group ?? particles);
      if (pipe !== project) p.draw(3);
      else if (sim.starRanges) {
        for (const [start, count] of sim.starRanges) p.draw(count, 1, start);
        for (const [start, count] of sim.clouds) p.draw(count, 1, start);
      } else p.draw(sim.count);
      p.end();
    }
  }
  return {resize, inputs, draw};
}
