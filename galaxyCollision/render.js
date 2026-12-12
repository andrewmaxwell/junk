/*
Each star is one pixel of light, added into a float texture, so a million faint
stars sum to glowing disks and dense cores glow toward white after tone
mapping instead of clipping.

A star's light falls off with the square of its distance from the camera,
which keeps a galaxy's surface brightness the same at any zoom, as in real
photographs: zoomed out, the same light lands on fewer pixels.

A soft glow (bloom) is added around bright areas, from a blurred half-size copy.

Tone mapping compresses brightness but keeps each pixel's hue, only fading
toward white where a color can't get any brighter, so yellow cores and blue
outer disks keep their color instead of all washing out to gray.

Far behind everything is a fixed sky of faint foreground stars, at infinity, so
they turn with the view but never move or get closer.
*/

const starCode = /* wgsl */ `
struct View {
  viewProj: mat4x4f,
  brightness: f32,
  refDist: f32,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;

struct Dot {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}

// each star lights one pixel; the tone pass softens them a little
@vertex
fn vs(@builtin(vertex_index) i: u32) -> Dot {
  let star = pos[i];
  // sky stars (negative brightness) sit at infinity, with a fixed brightness
  let sky = star.w < 0.0;
  let clip = view.viewProj * vec4f(star.xyz, select(1.0, 0.0, sky));
  var out: Dot;
  if (clip.w < 0.05) {
    out.position = vec4f(2, 2, 2, 1);
    return out;
  }
  out.position = vec4f(clip.xy, 0, clip.w);
  let falloff = view.refDist / clip.w;
  let light = select(star.w * view.brightness * falloff * falloff, -star.w, sky);
  out.color = unpack4x8unorm(colors[i]).rgb * light;
  return out;
}

@fragment
fn fs(in: Dot) -> @location(0) vec4f {
  return vec4f(in.color, 1);
}
`;

const fullscreen = /* wgsl */ `
@vertex
fn vs(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
  return vec4f(p * 2.0 - 1.0, 0, 1);
}
`;

// half-size copy of the image, blurred one direction at a time
const blurCode = /* wgsl */ `
${fullscreen}
struct Blur { dir: vec2f, scale: f32, _pad: f32 }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> blur: Blur;

@fragment
fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(src));
  // p is in this target's pixels; uv is the same spot in the source
  let uv = p.xy * blur.scale / size;
  let step = blur.dir / size;
  var sum = vec3f(0);
  var total = 0.0;
  for (var k = -8; k <= 8; k++) {
    let w = exp(-f32(k * k) / 18.0);
    sum += textureSampleLevel(src, samp, uv + step * f32(k), 0.0).rgb * w;
    total += w;
  }
  return vec4f(sum / total, 1);
}
`;

const toneCode = /* wgsl */ `
${fullscreen}
struct Tone { bloom: f32, _a: f32, _b: f32, _c: f32 }
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> tone: Tone;

@fragment
fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let uv = p.xy / vec2f(textureDimensions(hdr));
  // a small tent filter turns one-pixel stars into soft dots
  let at = vec2i(p.xy);
  var c = vec3f(0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let w = f32((2 - abs(dx)) * (2 - abs(dy))) / 16.0;
      c += textureLoad(hdr, at + vec2i(dx, dy), 0).rgb * w;
    }
  }
  c += textureSampleLevel(glow, samp, uv, 0.0).rgb * tone.bloom;
  // compress the luminance smoothly toward 1, keeping the hue
  let lum = max(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
  let mappedLum = 1.0 - exp(-lum);
  var mapped = c * (mappedLum / lum);
  // where a channel would pass 1, mix toward gray of the same luminance just
  // enough to fit: bright cores fade to white instead of clipping to a hue
  let top = max(mapped.r, max(mapped.g, mapped.b));
  if (top > 1.0) {
    mapped = mix(vec3f(mappedLum), mapped, (1.0 - mappedLum) / (top - mappedLum));
  }
  return vec4f(pow(mapped, vec3f(1.0 / 2.2)), 1);
}
`;

export const makeRenderer = (device, context, format) => {
  const hdrFormat = 'rgba16float';
  const add = {
    color: {srcFactor: 'one', dstFactor: 'one', operation: 'add'},
    alpha: {srcFactor: 'one', dstFactor: 'one', operation: 'add'},
  };

  const starModule = device.createShaderModule({code: starCode});
  const starPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: starModule, entryPoint: 'vs'},
    fragment: {
      module: starModule,
      entryPoint: 'fs',
      targets: [{format: hdrFormat, blend: add}],
    },
    primitive: {topology: 'point-list'},
  });

  const blurModule = device.createShaderModule({code: blurCode});
  const blurPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: blurModule, entryPoint: 'vs'},
    fragment: {
      module: blurModule,
      entryPoint: 'fs',
      targets: [{format: hdrFormat}],
    },
  });

  const toneModule = device.createShaderModule({code: toneCode});
  const tonePipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: toneModule, entryPoint: 'vs'},
    fragment: {module: toneModule, entryPoint: 'fs', targets: [{format}]},
  });

  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
  });
  const uniform = (size) =>
    device.createBuffer({
      size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  const viewBuf = uniform(80);
  const toneBuf = uniform(16);
  const blurBufs = [uniform(16), uniform(16)];

  // the sky: random directions, faint, in star colors from red to blue-white
  const SKY_STARS = 5000;
  const skyPos = new Float32Array(SKY_STARS * 4);
  const skyColors = new Uint32Array(SKY_STARS);
  for (let i = 0; i < SKY_STARS; i++) {
    const z = 2 * Math.random() - 1;
    const a = 2 * Math.PI * Math.random();
    const r = Math.sqrt(1 - z * z);
    // mostly very faint, a few brighter
    const light = 0.004 + 0.06 * Math.random() ** 6;
    skyPos.set([r * Math.cos(a), r * Math.sin(a), z, -light], i * 4);
    const t = Math.random();
    const [cr, cg, cb] = [1, 0.75 + 0.25 * t, 0.5 + 0.5 * t];
    skyColors[i] =
      ((cr * 255) | ((cg * 255) << 8) | ((cb * 255) << 16) | (255 << 24)) >>> 0;
  }
  const skyBuffer = (data) => {
    const buf = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buf, 0, data);
    return buf;
  };
  const skyGroup = device.createBindGroup({
    layout: starPipeline.getBindGroupLayout(0),
    entries: [
      {binding: 0, resource: {buffer: viewBuf}},
      {binding: 1, resource: {buffer: skyBuffer(skyPos)}},
      {binding: 2, resource: {buffer: skyBuffer(skyColors)}},
    ],
  });

  let hdr, glowA, glowB, blurGroups, toneGroup;
  let starGroup, starGroupFor;

  const resize = (width, height) => {
    for (const t of [hdr, glowA, glowB]) t?.destroy();
    const tex = (w, h) =>
      device.createTexture({
        size: [Math.max(1, w), Math.max(1, h)],
        format: hdrFormat,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    hdr = tex(width, height);
    const gw = Math.ceil(width / 2);
    const gh = Math.ceil(height / 2);
    glowA = tex(gw, gh);
    glowB = tex(gw, gh);
    // across, from the full image into glowA (scale 2: a glow pixel covers
    // two image pixels), then down, from glowA into glowB
    device.queue.writeBuffer(blurBufs[0], 0, new Float32Array([2, 0, 2, 0]));
    device.queue.writeBuffer(blurBufs[1], 0, new Float32Array([0, 1, 1, 0]));
    blurGroups = [
      [hdr, blurBufs[0]],
      [glowA, blurBufs[1]],
    ].map(([src, buffer]) =>
      device.createBindGroup({
        layout: blurPipeline.getBindGroupLayout(0),
        entries: [
          {binding: 0, resource: src.createView()},
          {binding: 1, resource: sampler},
          {binding: 2, resource: {buffer}},
        ],
      }),
    );
    toneGroup = device.createBindGroup({
      layout: tonePipeline.getBindGroupLayout(0),
      entries: [
        {binding: 0, resource: hdr.createView()},
        {binding: 1, resource: glowB.createView()},
        {binding: 2, resource: sampler},
        {binding: 3, resource: {buffer: toneBuf}},
      ],
    });
  };

  const pass = (encoder, target, pipeline, group, clear) => {
    const p = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: target.createView(),
          loadOp: clear ? 'clear' : 'load',
          clearValue: [0, 0, 0, 1],
          storeOp: 'store',
        },
      ],
    });
    p.setPipeline(pipeline);
    p.setBindGroup(0, group);
    return p;
  };

  const draw = (encoder, sim, v) => {
    if (sim.pos && starGroupFor !== sim.pos) {
      starGroupFor = sim.pos;
      starGroup = device.createBindGroup({
        layout: starPipeline.getBindGroupLayout(0),
        entries: [
          {binding: 0, resource: {buffer: viewBuf}},
          {binding: 1, resource: {buffer: sim.pos}},
          {binding: 2, resource: {buffer: sim.colors}},
        ],
      });
    }
    const viewData = new Float32Array(20);
    viewData.set(v.viewProj, 0);
    viewData.set([v.brightness, v.refDist], 16);
    device.queue.writeBuffer(viewBuf, 0, viewData);
    device.queue.writeBuffer(toneBuf, 0, new Float32Array([v.bloom, 0, 0, 0]));

    const stars = pass(encoder, hdr, starPipeline, skyGroup, true);
    stars.draw(SKY_STARS);
    if (sim.pos) {
      stars.setBindGroup(0, starGroup);
      stars.draw(sim.count);
    }
    stars.end();

    for (const [target, group] of [
      [glowA, blurGroups[0]],
      [glowB, blurGroups[1]],
    ]) {
      const p = pass(encoder, target, blurPipeline, group, true);
      p.draw(3);
      p.end();
    }

    const screen = pass(
      encoder,
      context.getCurrentTexture(),
      tonePipeline,
      toneGroup,
      true,
    );
    screen.draw(3);
    screen.end();
  };

  return {resize, draw};
};
