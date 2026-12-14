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

Dust dims and reddens the light behind it. The dust is the simulation's gas
(sim.js): each frame every gas cloud is drawn as a small soft disk into a
dust map, adding up, at each pixel, the optical depth and where along the
line of sight the dust is (its mean depth and spread). Each star then looks
up its pixel and is dimmed by the share of that dust in front of it. So an
edge-on disk shows a dark lane in front of its bulge's far side, while stars
in front of the lane shine through. Its opacity is the Milky Way's: an
optical depth of 1 (visible light) per 22 suns of gas per square parsec
(1.9×10²¹ hydrogen atoms per cm² per magnitude, Bohlin et al. 1978), and blue
light is dimmed 1.3 times as much as green, red 0.75 times (Cardelli et al.
1989), so dusty light turns brown.

Far behind everything is a fixed sky of faint foreground stars, at infinity, so
they turn with the view but never move or get closer.
*/

import {KIND, MYR_PER_TIME} from './galaxies.js';

// optical depth per unit of gas surface density (2×10¹¹ suns per (3 kpc)²)
const DUST = 1000;
// how wide a gas cloud's dust is drawn, in world units (150 pc)
const DUST_SIZE = 0.05;

const viewCode = /* wgsl */ `
struct View {
  viewProj: mat4x4f,
  brightness: f32,
  refDist: f32,
  // galaxy time, in its own units
  time: f32,
  // clip x and y per world unit at depth 1
  focal: vec2f,
  // the image's size
  pixels: vec2f,
  // the depth of the middle of the box, which dust depths are counted from
  origin: f32,
}
@group(0) @binding(0) var<uniform> view: View;
`;

// gas clouds as soft disks of dust, adding up optical depth τ, τ × depth and
// τ × depth²
const dustCode = /* wgsl */ `${viewCode}
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var<storage, read> acc: array<vec4f>;

struct Blob {
  @builtin(position) position: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) tau: f32,
  @location(2) @interpolate(flat) depth: f32,
}

const CORNERS = array<vec2f, 6>(
  vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1),
  vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1),
);

@vertex
fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Blob {
  var out: Blob;
  out.position = vec4f(2, 2, 2, 1);
  // clouds that have turned into stars have no gas left
  if (colors[i] >> 24u != ${KIND.cloud}u) { return out; }
  let clip = view.viewProj * vec4f(pos[i].xyz, 1);
  if (clip.w < 0.05) { return out; }
  // at least 1.5 pixels across, so it can't fall between pixels
  let pixel = 2.0 * clip.w / (view.focal.y * view.pixels.y);
  let h = max(${DUST_SIZE}, 1.5 * pixel);
  let q = CORNERS[v];
  out.position = clip + vec4f(q * h * view.focal, 0, 0);
  out.q = q;
  // the cloud's mass (in acc.w) spread over the disk as (1 - r²)², whose
  // area is πh²/3
  out.tau = ${DUST}.0 * acc[i].w * 3.0 / (3.14159265 * h * h);
  out.depth = clip.w - view.origin;
  return out;
}

@fragment
fn fs(in: Blob) -> @location(0) vec4f {
  let r2 = dot(in.q, in.q);
  if (r2 >= 1.0) { discard; }
  let tau = in.tau * (1.0 - r2) * (1.0 - r2);
  return vec4f(tau, tau * in.depth, tau * in.depth * in.depth, 0);
}
`;

const starCode = /* wgsl */ `${viewCode}
const MYR_PER_TIME = ${MYR_PER_TIME};

// the color of a cluster of stars all born together, by log10 of its age in
// millions of years: blue while its hot massive stars live, white once only
// A stars are left, then yellow like the old disk
const AGES = array<vec3f, 6>(
  vec3f(0.45, 0.6, 1.0),  // 3 Myr
  vec3f(0.6, 0.72, 1.0),  // 30 Myr
  vec3f(0.82, 0.87, 1.0), // 100 Myr
  vec3f(1.0, 0.93, 0.85), // 300 Myr
  vec3f(1.0, 0.86, 0.68), // 1 Gyr
  vec3f(1.0, 0.78, 0.55), // 3 Gyr
);
const AGE_LOGS = array<f32, 6>(0.5, 1.5, 2.0, 2.5, 3.0, 3.5);

fn clusterColor(age: f32) -> vec3f {
  // log10, which WGSL lacks
  let l = log2(max(age, 3.0)) * 0.30103;
  for (var k = 1; k < 6; k++) {
    if (l < AGE_LOGS[k]) {
      return mix(AGES[k - 1], AGES[k], (l - AGE_LOGS[k - 1]) / (AGE_LOGS[k] - AGE_LOGS[k - 1]));
    }
  }
  return AGES[5];
}

// how a cluster's light fades as its brightest stars die, about as age^-0.8
// (Bruzual & Charlot 2003, visible light), relative to one 10 Myr old
fn clusterFade(age: f32) -> f32 {
  return pow(max(age, 3.0) / 10.0, -0.8);
}

// starlight of a young star, relative to an old one of the same brightness
const YOUNG_LIGHT = 48.0;

/*
The pink glow of hydrogen lit by a new cluster's hottest stars (Hα, with a
little Hβ and [O III] blue): drawn around the cluster's cloud, as bright in
all as its stars × NEBULA_LIGHT, and fading as those stars die within about
12 million years. Its radius starts at 0.03 units (90 pc, about the spread
of the cluster's stars) and grows 12 pc per million years, as lit gas
expands at about its sound speed (10 km/s ≈ 10 pc/Myr).
*/
const NEBULA_LIGHT = 50.0;
const NEBULA_LIFE = 12.0;
const NEBULA = vec3f(1.0, 0.25, 0.5);
const NEBULA_START = 0.03;
const NEBULA_GROWTH = 0.004;

@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var dust: texture_2d<f32>;

// how much of the light from this depth gets through the dust at this
// point of the screen, by color
fn throughDust(clip: vec4f) -> vec3f {
  let ndc = clip.xy / clip.w;
  let at = vec2i((vec2f(ndc.x, -ndc.y) * 0.5 + 0.5) * view.pixels);
  if (any(at < vec2i(0)) || any(at >= vec2i(view.pixels))) { return vec3f(1); }
  let d = textureLoad(dust, at, 0).xyz;
  if (d.x < 1e-4) { return vec3f(1); }
  // in 16-bit floats the sums can overflow: then take the dust to be
  // spread far along the line of sight, half of it in front
  let mean = select(0.0, d.y / d.x, abs(d.y / d.x) < 1e4);
  let spread = select(1e4, sqrt(max(d.z / d.x - mean * mean, ${DUST_SIZE ** 2})), d.z < 6e4);
  // the share of the dust in front of this star, a smooth step through the
  // dust's spread
  let front = 1.0 / (1.0 + exp(-1.7 * (clip.w - view.origin - mean) / spread));
  return exp(-d.x * front * vec3f(0.75, 1.0, 1.3));
}

struct Dot {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}

// each star lights one pixel; the tone pass softens them a little
@vertex
fn vs(@builtin(vertex_index) i: u32) -> Dot {
  let star = pos[i];
  let packed = colors[i];
  let kind = packed >> 24u;
  // sky stars (old, with negative brightness) sit at infinity, with a fixed
  // brightness
  let sky = kind == ${KIND.old}u && star.w < 0.0;
  let clip = view.viewProj * vec4f(star.xyz, select(1.0, 0.0, sky));
  var out: Dot;
  if (clip.w < 0.05) {
    out.position = vec4f(2, 2, 2, 1);
    return out;
  }
  out.position = vec4f(clip.xy, 0, clip.w);
  let falloff = view.refDist / clip.w;
  if (sky) {
    out.color = unpack4x8unorm(packed).rgb * -star.w;
    return out;
  }
  let through = throughDust(clip);
  if (kind == ${KIND.old}u) {
    out.color = unpack4x8unorm(packed).rgb * star.w * view.brightness * falloff * falloff * through;
    return out;
  }
  // young stars keep their birth time in w and their brightness in the low bits
  let age = (view.time - star.w) * MYR_PER_TIME;
  let own = f32(packed & 0xffffu) / 4096.0 * view.brightness * falloff * falloff;
  if (kind == ${KIND.young}u) {
    out.color = clusterColor(age) * clusterFade(age) * YOUNG_LIGHT * own * through;
  } else {
    // not born yet
    out.position = vec4f(2, 2, 2, 1);
  }
  return out;
}

struct Glow {
  @builtin(position) position: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) color: vec3f,
}

const CORNERS = array<vec2f, 6>(
  vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1),
  vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1),
);

// a cloud that has made its cluster in the last NEBULA_LIFE million years,
// as a soft disk of pink light
@vertex
fn vsNebula(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Glow {
  var out: Glow;
  out.position = vec4f(2, 2, 2, 1);
  let packed = colors[i];
  if (packed >> 24u != ${KIND.spent}u) { return out; }
  let cloud = pos[i];
  // a spent cloud keeps the time it made its cluster in w
  let age = (view.time - cloud.w) * MYR_PER_TIME;
  if (age < 0.0 || age >= NEBULA_LIFE) { return out; }
  let clip = view.viewProj * vec4f(cloud.xyz, 1);
  if (clip.w < 0.05) { return out; }
  // how wide a pixel is at this depth, in world units
  let pixel = 2.0 * clip.w / (view.focal.y * view.pixels.y);
  let h = max(NEBULA_START + NEBULA_GROWTH * age, 1.5 * pixel);
  let q = CORNERS[v];
  out.position = clip + vec4f(q * h * view.focal, 0, 0);
  out.q = q;
  let falloff = view.refDist / clip.w;
  let light = f32(packed & 0xffffffu) / 256.0 * NEBULA_LIGHT * (1.0 - age / NEBULA_LIFE);
  // spread as (1 - r²) over the disk, whose pixels number π (h / pixel)²
  let spread = 2.0 / (3.14159265 * (h / pixel) * (h / pixel));
  out.color = NEBULA * light * spread * view.brightness * falloff * falloff * throughDust(clip);
  return out;
}

@fragment
fn fsNebula(in: Glow) -> @location(0) vec4f {
  let r2 = dot(in.q, in.q);
  if (r2 >= 1.0) { discard; }
  return vec4f(in.color * (1.0 - r2), 1);
}

@fragment
fn fs(in: Dot) -> @location(0) vec4f {
  return vec4f(in.color, 1);
}

// sky stars go straight onto the finished image, so the black point and
// exposure meant for galaxy light leave them alone
@fragment
fn fsSky(in: Dot) -> @location(0) vec4f {
  return vec4f(pow(in.color, vec3f(1.0 / 2.2)), 0);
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
  var sum = vec4f(0);
  var total = 0.0;
  for (var k = -8; k <= 8; k++) {
    let w = exp(-f32(k * k) / 18.0);
    sum += textureSampleLevel(src, samp, uv + step * f32(k), 0.0) * w;
    total += w;
  }
  return sum / total;
}
`;

// the histogram's bins: quarter stops from 2^-BIN_LOW up
const BINS = 128;
const BIN_LOW = 16;

const toneCode = /* wgsl */ `
${fullscreen}
struct Tone {
  bloom: f32,
  // the luminance shown as full white, set by auto exposure
  white: f32,
  // below this the curve is nearly linear, above it nearly logarithmic
  soft: f32,
  // 1 on frames whose brightness is being measured
  measure: f32,
  // subtracted from every pixel's luminance, like a photo's sky background
  black: f32,
}
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> tone: Tone;
// how many pixels fall in each quarter-stop of brightness, for auto exposure
@group(0) @binding(4) var<storage, read_write> histogram: array<atomic<u32>, ${BINS}>;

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
  var lum = max(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-9);

  // one pixel in 16 is enough to measure
  if (tone.measure > 0.5 && (at.x & 3) == 0 && (at.y & 3) == 0 && lum > ${2 ** -BIN_LOW}) {
    let bin = clamp(i32(floor((log2(lum) + ${BIN_LOW}.0) * 4.0)), 0, ${BINS - 1});
    atomicAdd(&histogram[bin], 1u);
  }

  // fade out light fainter than the background level, steeply but smoothly,
  // keeping the hue (subtracting it leaves a ragged edge where the haze is
  // cut). Even at 2% of white, haze shows as gray on screen.
  // (written as a ratio below 1 where it matters, so it can't overflow:
  // lum / black to the 4th overflowed to NaN, which shows as black)
  let lit = max(lum / (1.0 + pow(tone.black / lum, 4.0)), 1e-9);
  c *= lit / lum;
  lum = lit;

  // an asinh stretch, as astronomers use for color images (Lupton et al.
  // 2004): linear for faint light, logarithmic for bright, so a core a
  // thousand times brighter than the disk still shows its shape. It scales
  // all three channels alike, so colors keep their hue.
  let mappedLum = min(asinh(lum / tone.soft) / asinh(tone.white / tone.soft), 1.0);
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

  // 32-bit floats where they can be added up, as dust deep in an edge-on
  // disk times its depth squared can pass a 16-bit float's 65504
  const dustFormat = device.features.has('float32-blendable')
    ? 'rgba32float'
    : 'rgba16float';
  const dustModule = device.createShaderModule({code: dustCode});
  const dustPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: dustModule, entryPoint: 'vs'},
    fragment: {
      module: dustModule,
      entryPoint: 'fs',
      targets: [{format: dustFormat, blend: add}],
    },
  });

  const nebulaPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: starModule, entryPoint: 'vsNebula'},
    fragment: {
      module: starModule,
      entryPoint: 'fsNebula',
      targets: [{format: hdrFormat, blend: add}],
    },
  });

  const skyPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: starModule, entryPoint: 'vs'},
    fragment: {
      module: starModule,
      entryPoint: 'fsSky',
      targets: [{format, blend: add}],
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
  const viewBuf = uniform(112);
  const toneBuf = uniform(32);
  const histogram = device.createBuffer({
    size: BINS * 4,
    usage:
      GPUBufferUsage.STORAGE |
      GPUBufferUsage.COPY_SRC |
      GPUBufferUsage.COPY_DST,
  });
  const histogramRead = device.createBuffer({
    size: BINS * 4,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });

  /*
  Auto exposure: about four times a second the tone pass counts how bright
  the pixels it draws are, and the luminance that only the brightest 0.01% of
  lit pixels pass becomes white, so cores just reach white whatever the zoom
  or however many cores pile up. It eases in two stages, like the camera, so
  the brightness never visibly jumps.
  */
  const exposure = {
    measured: 0,
    goal: 0,
    white: 0,
    black: 0,
    blackGoal: 0,
    blackMeasured: 0,
    reading: false,
    last: 0,
  };
  // how many pixels the tone pass samples
  let sampled = 1;
  let measuring = false;
  const readHistogram = async () => {
    exposure.reading = true;
    try {
      await histogramRead.mapAsync(GPUMapMode.READ);
      const counts = new Uint32Array(histogramRead.getMappedRange().slice(0));
      histogramRead.unmap();
      const total = counts.reduce((a, b) => a + b, 0);
      if (total < 50) return;
      // the black point: the luminance 70% of the screen is darker than, so
      // a screen-filling haze fades to black, but a scene with more than 30%
      // of the screen empty, where that's zero, changes nothing
      let below = sampled - total;
      exposure.blackMeasured = 0;
      for (let b = 0; b < BINS && below < sampled * 0.7; b++) {
        below += counts[b];
        if (below >= sampled * 0.7)
          exposure.blackMeasured = 2 ** (b / 4 - BIN_LOW);
      }
      let seen = 0;
      let bin = BINS - 1;
      for (let b = 0; b < BINS; b++) {
        seen += counts[b];
        if (seen >= total * 0.9999) {
          bin = b;
          break;
        }
      }
      // log2 of the luminance at the top of that bin
      exposure.measured = (bin + 1) / 4 - BIN_LOW;
      // the first reading is taken as is, rather than faded into
      if (!exposure.white) {
        exposure.goal = exposure.white = exposure.measured;
      }
    } finally {
      exposure.reading = false;
    }
  };
  const ease = (seconds) => {
    const k = 1 - Math.exp(-seconds / 0.7);
    exposure.goal += (exposure.measured - exposure.goal) * k;
    exposure.white += (exposure.goal - exposure.white) * k;
    exposure.blackGoal += (exposure.blackMeasured - exposure.blackGoal) * k;
    exposure.black += (exposure.blackGoal - exposure.black) * k;
  };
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
  const skyBuffers = [viewBuf, skyBuffer(skyPos), skyBuffer(skyColors)];

  let hdr, glowA, glowB, dust, blurGroups, toneGroup, skyGroup;
  let starGroup, nebulaGroup, dustGroup, groupsFor;

  const resize = (width, height) => {
    sampled = Math.ceil(width / 4) * Math.ceil(height / 4);
    for (const t of [hdr, glowA, glowB, dust]) t?.destroy();
    groupsFor = null;
    const tex = (w, h) =>
      device.createTexture({
        size: [Math.max(1, w), Math.max(1, h)],
        format: hdrFormat,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    hdr = tex(width, height);
    dust = device.createTexture({
      size: [Math.max(1, width), Math.max(1, height)],
      format: dustFormat,
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    // sky stars go through the same shader, though dust doesn't touch them
    skyGroup = device.createBindGroup({
      layout: skyPipeline.getBindGroupLayout(0),
      entries: [
        ...skyBuffers.map((buffer, binding) => ({binding, resource: {buffer}})),
        {binding: 3, resource: dust.createView()},
      ],
    });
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
        {binding: 4, resource: {buffer: histogram}},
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
    if (group) p.setBindGroup(0, group);
    return p;
  };

  const draw = (encoder, sim, v) => {
    if (sim.pos && groupsFor !== sim.pos) {
      groupsFor = sim.pos;
      const buffers = [viewBuf, sim.pos, sim.colors];
      [starGroup, nebulaGroup] = [starPipeline, nebulaPipeline].map((p) =>
        device.createBindGroup({
          layout: p.getBindGroupLayout(0),
          entries: [
            ...buffers.map((buffer, binding) => ({
              binding,
              resource: {buffer},
            })),
            {binding: 3, resource: dust.createView()},
          ],
        }),
      );
      dustGroup = device.createBindGroup({
        layout: dustPipeline.getBindGroupLayout(0),
        entries: [...buffers, sim.acc].map((buffer, binding) => ({
          binding,
          resource: {buffer},
        })),
      });
    }
    const m = v.viewProj;
    const viewData = new Float32Array(28);
    viewData.set(m, 0);
    viewData.set([v.brightness, v.refDist, v.time], 16);
    // the view's rows are unit vectors, so the projection's scales are the
    // lengths of the first two rows; the origin's depth is its clip w
    viewData.set(
      [
        Math.hypot(m[0], m[4], m[8]),
        Math.hypot(m[1], m[5], m[9]),
        hdr.width,
        hdr.height,
        m[15],
      ],
      20,
    );
    device.queue.writeBuffer(viewBuf, 0, viewData);
    const now = performance.now();
    ease(Math.min(0.1, (now - (exposure.last || now)) / 1000));
    measuring = !exposure.reading && now - (exposure.measuredAt ?? 0) > 250;
    if (measuring) {
      exposure.measuredAt = now;
      encoder.clearBuffer(histogram);
    }
    // until the first reading, a guess
    const white = exposure.white ? 2 ** exposure.white : 4;
    device.queue.writeBuffer(
      toneBuf,
      0,
      new Float32Array([
        v.bloom,
        // the brightness setting is a nudge on top of auto exposure
        white / v.exposure,
        (white / v.exposure) * v.soft,
        measuring ? 1 : 0,
        exposure.black,
        0,
        0,
        0,
      ]),
    );
    exposure.last = now;

    const dusty = pass(encoder, dust, dustPipeline, sim.pos && dustGroup, true);
    for (const [first, count] of sim.pos && v.dust ? sim.clouds : []) {
      dusty.draw(6, count, 0, first);
    }
    dusty.end();

    const stars = pass(encoder, hdr, starPipeline, sim.pos && starGroup, true);
    if (sim.pos) {
      stars.draw(sim.count);
      stars.setPipeline(nebulaPipeline);
      stars.setBindGroup(0, nebulaGroup);
      for (const [first, count] of sim.clouds) stars.draw(6, count, 0, first);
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
    screen.setPipeline(skyPipeline);
    screen.setBindGroup(0, skyGroup);
    screen.draw(SKY_STARS);
    screen.end();
    if (measuring)
      encoder.copyBufferToBuffer(histogram, 0, histogramRead, 0, BINS * 4);
  };

  // call after submitting the frame that draw() encoded
  const submitted = () => {
    if (measuring) readHistogram();
  };

  return {resize, draw, submitted};
};
