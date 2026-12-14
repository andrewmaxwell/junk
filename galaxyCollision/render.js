/*
Each star is one pixel of light, added into a float texture, so a million faint
stars sum to glowing disks and dense cores glow toward white after tone
mapping instead of clipping.

A star's light falls off with the square of its distance from the camera,
which keeps a galaxy's surface brightness the same at any zoom, as in real
photographs: zoomed out, the same light lands on fewer pixels.

The alpha channel counts stellar tracers. Its blurred value estimates local
sampling density independently of their color or light. Before tone mapping
we redistribute part of their light at two scales, keeping a sharp component
and giving sparse streams a broader footprint than well-sampled cores.

A soft glow (bloom) is added around bright areas, from a blurred half-size copy.

The photographic look tints populations before dust absorption. After the
asinh stretch, roll off highlights, adjust saturation and compress colors
toward neutral as they approach the limits of the display.

Dust dims and reddens the light behind it. The dust is the simulation's gas
(sim.js): each frame every gas cloud is drawn as a small soft disk into a
dust map. Each pixel has eight layers spanning its nearest to farthest gas.
Stars and nebulae see the opacity in front of them, including a partial
contribution from layers they are embedded in. So an
edge-on disk shows a dark lane in front of its bulge's far side, while stars
in front of the lane shine through. Its opacity is the Milky Way's: an
optical depth of 1 (visible light) per 22 suns of gas per square parsec
(1.9×10²¹ hydrogen atoms per cm² per magnitude, Bohlin et al. 1978), and blue
light is dimmed 1.3 times as much as green, red 0.75 times (Cardelli et al.
1989), so dusty light turns brown.

Far behind everything is a fixed sky of faint foreground stars, at infinity, so
they turn with the view but never move or get closer.
*/

import {AGES, METALS, MAX_AGE, populationTable} from './populations.js';
import {KIND, MYR_PER_TIME, TRACER_MASS} from './galaxies.js';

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
  photographic: f32,
  // clip x and y per world unit at depth 1
  focal: vec2f,
  // the image's size
  pixels: vec2f,
  // the depth of the middle of the box, which dust depths are counted from
  origin: f32,
  dustEnabled: f32,
  dustPixels: vec2f,
  synthesis: f32,
}
@group(0) @binding(0) var<uniform> view: View;
`;

// Four RGBA16F attachments fit the standard 32-byte color limit. Each
// holds two (opacity, opacity × offset from layer center) pairs. Keeping
// offsets local avoids subtracting large depth moments in half precision.
const dustGrid = /* wgsl */ `
struct DustGrid { near: f32, step: f32 }
fn layers(bounds: vec2f) -> DustGrid {
  return DustGrid(bounds.x, max((-bounds.y - bounds.x) / 7.0, ${DUST_SIZE}));
}
`;

const dustCode = /* wgsl */ `${viewCode}
${dustGrid}
@group(0) @binding(4) var boundsMap: texture_2d<f32>;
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

fn cloud(v: u32, i: u32, thermal: bool) -> Blob {
  var out: Blob;
  out.position = vec4f(2, 2, 2, 1);
  // clouds that have turned into stars have no gas left
  if (colors[i] >> 24u != ${KIND.cloud}u) { return out; }
  let clip = view.viewProj * vec4f(pos[i].xyz, 1);
  if (clip.w < 0.05) { return out; }
  // Keep the projected radius at least 1.5 dust texels.
  let pixel = 2.0 * clip.w / (view.focal.y * view.dustPixels.y);
  let h = max(select(${DUST_SIZE},0.15,thermal), 1.5 * pixel);
  let q = CORNERS[v];
  out.position = clip + vec4f(q * h * view.focal, 0, 0);
  out.q = q;
  // the cloud's mass (in acc.w) spread over the disk as (1 - r²)², whose
  // area is πh²/3
  out.tau = ${DUST}.0 * acc[i].w * 3.0 / (3.14159265 * h * h);
  out.depth = select(clip.w - view.origin, pos[i].w, thermal);
  return out;
}

@vertex
fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Blob {
  return cloud(v,i,false);
}
@vertex
fn vsHeat(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Blob {
  return cloud(v,i,true);
}
// A column-density projection colored by specific internal energy.
// This is a diagnostic, not the light emitted in a particular band.
@fragment
fn fsHeat(in: Blob) -> @location(0) vec4f {
  let r2 = dot(in.q,in.q);
  if (r2 >= 1.0) { discard; }
  let u = in.depth;
  let warm = smoothstep(0.00020,0.0012,u);
  let hot = smoothstep(0.0012,0.004,u);
  let peak = smoothstep(0.004,0.025,u);
  var tint = mix(vec3f(0.025,0.10,0.42),vec3f(0.025,0.78,0.95),warm);
  tint = mix(tint,vec3f(2.0,0.18,0.035),hot);
  tint = mix(tint,vec3f(4.0,2.4,0.38),peak);
  return vec4f(tint * in.tau * (1.0-r2)*(1.0-r2),0.0);
}

// A component-wise minimum of (z, -z) finds both ends in one pass.
@fragment
fn bounds(in: Blob) -> @location(0) vec2f {
  if (dot(in.q, in.q) >= 1.0) { discard; }
  return vec2f(in.depth, -in.depth);
}

struct DustLayers {
  @location(0) a: vec4f,
  @location(1) b: vec4f,
  @location(2) c: vec4f,
  @location(3) d: vec4f,
}

@fragment
fn fs(in: Blob) -> DustLayers {
  let r2 = dot(in.q, in.q);
  if (r2 >= 1.0) { discard; }
  let tau = in.tau * (1.0 - r2) * (1.0 - r2);
  let grid = layers(textureLoad(boundsMap, vec2i(in.position.xy), 0).xy);
  // Linear weights avoid popping as a cloud crosses a layer boundary.
  let z = (in.depth - grid.near) / grid.step;
  let lo = min(6u, u32(clamp(z, 0.0, 7.0)));
  let offset = z - f32(lo);
  let farTau = tau * clamp(offset, 0.0, 1.0);
  let nearTau = tau - farTau;
  var bins: array<vec2f, 8>;
  bins[lo] = vec2f(nearTau, nearTau * offset);
  bins[lo + 1u] = vec2f(farTau, farTau * (offset - 1.0));
  return DustLayers(vec4f(bins[0], bins[1]), vec4f(bins[2], bins[3]),
                    vec4f(bins[4], bins[5]), vec4f(bins[6], bins[7]));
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
// Linear RGB palette for a color-enhanced exposure. Keep the same age
// anchors and intrinsic luminance as the original stellar populations.
const PHOTO_AGES = array<vec3f, 6>(
  vec3f(0.14, 0.39, 1.0),
  vec3f(0.23, 0.49, 1.0),
  vec3f(0.46, 0.70, 1.0),
  vec3f(0.92, 0.95, 1.0),
  vec3f(1.0, 0.80, 0.57),
  vec3f(1.0, 0.62, 0.32),
);
fn recolor(base: vec3f, tint: vec3f) -> vec3f {
  let y = vec3f(0.2126, 0.7152, 0.0722);
  return tint * (dot(base, y) / dot(tint, y));
}
@group(0) @binding(8) var<storage, read> spectra: array<vec4f>;

// Bilinear lookup, with the endpoints held outside the tabulated range.
fn population(age: f32, packed: u32) -> vec4f {
  let x = clamp(log2(max(age,1.0))*${(AGES - 1) / Math.log2(MAX_AGE)},0.0,${AGES - 1}.0);
  let y = f32((packed>>16u)&255u)*${(METALS - 1) / 255};
  let col = min(u32(x),${AGES - 2}u);
  let row = min(u32(y),${METALS - 2}u);
  let a = row*${AGES}u+col;
  let b = a+${AGES}u;
  return mix(mix(spectra[a], spectra[a+1u], x-f32(col)),
             mix(spectra[b], spectra[b+1u], x-f32(col)), y-f32(row));
}

fn stellarLight(age: f32, packed: u32) -> vec3f {
  let rgb = population(age,packed).rgb;
  if (view.photographic < 0.5) { return rgb; }
  return recolor(rgb, pow(rgb, vec3f(1.45)));
}

// Legacy palette for side-by-side comparisons.
const AGE_LOGS = array<f32, 6>(0.5, 1.5, 2.0, 2.5, 3.0, 3.5);

fn clusterColor(age: f32) -> vec3f {
  // log10, which WGSL lacks
  let l = min(log2(max(age, 3.0)) * 0.30103, AGE_LOGS[5]);
  var k = 1;
  while (k < 5 && l > AGE_LOGS[k]) { k++; }
  let f = (l - AGE_LOGS[k - 1]) / (AGE_LOGS[k] - AGE_LOGS[k - 1]);
  let base = mix(AGES[k - 1], AGES[k], f);
  if (view.photographic < 0.5) { return base; }
  return recolor(base, mix(PHOTO_AGES[k - 1], PHOTO_AGES[k], f));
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
${dustGrid}
@group(0) @binding(3) var boundsMap: texture_2d<f32>;
@group(0) @binding(4) var dustA: texture_2d<f32>;
@group(0) @binding(5) var dustB: texture_2d<f32>;
@group(0) @binding(6) var dustC: texture_2d<f32>;
@group(0) @binding(7) var dustD: texture_2d<f32>;

// Read just the dust in front. The finite cloud thickness keeps stars
// crossing a sheet from blinking. Empty layers add zero.
fn foreground(bin: vec2f, center: f32, stepSize: f32, z: f32) -> f32 {
  let mean = center + stepSize * bin.y / max(bin.x, 1e-7);
  return bin.x / (1.0 + exp(clamp((mean - z) * ${(1.7 / DUST_SIZE).toFixed(3)}, -40.0, 40.0)));
}
fn throughDust(pixel: vec2f, depth: f32) -> vec3f {
  if (view.dustEnabled < 0.5) { return vec3f(1); }
  let at = vec2i(pixel * view.dustPixels / view.pixels);
  if (any(at < vec2i(0)) || any(at >= vec2i(view.dustPixels))) { return vec3f(1); }
  let bounds = textureLoad(boundsMap, at, 0).xy;
  if (bounds.x > -bounds.y) { return vec3f(1); }
  let grid = layers(bounds);
  let pairs = array<vec4f, 4>(textureLoad(dustA, at, 0), textureLoad(dustB, at, 0),
                             textureLoad(dustC, at, 0), textureLoad(dustD, at, 0));
  var tau = 0.0;
  for (var i = 0; i < 4; i++) {
    let center = grid.near + f32(2 * i) * grid.step;
    tau += foreground(pairs[i].xy, center, grid.step, depth);
    tau += foreground(pairs[i].zw, center + grid.step, grid.step, depth);
  }
  return exp(-tau * vec3f(0.75, 1.0, 1.3));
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
  if (kind != ${KIND.old}u && kind != ${KIND.young}u) {
    out.position = vec4f(2, 2, 2, 1);
    return out;
  }
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * view.pixels;
  let through = throughDust(pixel, clip.w - view.origin);
  if (kind == ${KIND.old}u) {
    let palette = packed & 255u;
    let disk = clamp((f32(palette)-1.0)/32.0,0.0,1.0);
    let fraction = select(disk,0.0,palette==34u);
    var color = unpack4x8unorm(packed).rgb;
    if (view.synthesis > 0.5) {
      let age = f32((packed>>8u)&255u)*50.0 + view.time*MYR_PER_TIME;
      // the mass each tracer stands for, with an old disk star's as the unit
      let mass = select(select(1.0,${TRACER_MASS.bulge / TRACER_MASS.disk},palette==0u),${TRACER_MASS.elliptical / TRACER_MASS.disk},palette==34u);
      color = stellarLight(age,packed)*mass;
    } else {
      if (palette<=34u) {
        color = round(mix(vec3f(1.0,0.68,0.36),vec3f(1.0,0.86,0.68),fraction)*255.0)/255.0;
      }
      if (view.photographic > 0.5) {
        let tint = clamp((color.b - 0.36) / (0.68 - 0.36), 0.0, 1.0);
        color = recolor(color, mix(vec3f(1.0, 0.51, 0.18), vec3f(1.0, 0.92, 0.82), tint));
      }
    }
    out.color = color * star.w * view.brightness * falloff * falloff * through;
    return out;
  }
  // young stars keep their birth time in w and their brightness in the low bits
  let age = (view.time - star.w) * MYR_PER_TIME;
  let own = f32(packed & 0xffffu) / 4096.0 * view.brightness * falloff * falloff;
  if (view.synthesis > 0.5) {
    // Equal numbers of old and young disk tracers. 15% already formed.
    out.color = stellarLight(age,packed) * (0.2 / (0.8*0.85)) * own * through;
  } else {
    out.color = clusterColor(age) * clusterFade(age) * YOUNG_LIGHT * own * through;
  }
  return out;
}

struct Glow {
  @builtin(position) position: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) color: vec3f,
  @location(2) @interpolate(flat) depth: f32,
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
  var ionizing = 1.0 - age / NEBULA_LIFE;
  if (view.synthesis > 0.5) {
    ionizing = population(age,packed).w * (1.0-smoothstep(9.0,NEBULA_LIFE,age));
  }
  let light = f32(packed & 0xffffu) / 256.0 * NEBULA_LIGHT * ionizing;
  // spread as (1 - r²) over the disk, whose pixels number π (h / pixel)²
  let spread = 2.0 / (3.14159265 * (h / pixel) * (h / pixel));
  let emission = select(NEBULA, recolor(NEBULA, vec3f(1.0, 0.065, 0.24)), view.photographic > 0.5);
  out.color = emission * light * spread * view.brightness * falloff * falloff;
  out.depth = clip.w - view.origin;
  return out;
}

@fragment
fn fsNebula(in: Glow) -> @location(0) vec4f {
  let r2 = dot(in.q, in.q);
  if (r2 >= 1.0) { discard; }
  return vec4f(in.color * (1.0 - r2) * throughDust(in.position.xy, in.depth), 0);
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

const toneUniform = /* wgsl */ `
struct Tone {
  bloom: f32,
  // reference luminance set by auto exposure
  white: f32,
  // below this the curve is nearly linear, above it nearly logarithmic
  soft: f32,
  // 1 on frames whose brightness is being measured
  measure: f32,
  // subtracted from every pixel's luminance, like a photo's sky background
  black: f32,
  starlight: f32,
  // approximate flux of a typical disk particle at the origin
  unitLight: f32,
  saturation: f32,
  photographic: f32,
}
`;

// Split at the source, so the same light removed from point samples lands
// in the continuous field. A block is 2x2 image pixels, like the bloom map.
const splitCode = /* wgsl */ `
${fullscreen}
${toneUniform}
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> tone: Tone;
struct Layers {
  @location(0) narrow: vec4f,
  @location(1) wide: vec4f,
}
@fragment
fn fs(@builtin(position) p: vec4f) -> Layers {
  let uv = 2.0 * p.xy / vec2f(textureDimensions(hdr));
  let block = textureSampleLevel(hdr, samp, uv, 0.0);
  let density = textureLoad(glow, vec2i(p.xy), 0).a;
  // In a dense core a pixel already contains several tracers. In the
  // outskirts let the broad kernel take over as spacing grows beyond 4 px.
  let broad = 1.0 / (1.0 + 16.0 * density);
  let flux = max(block.r, max(block.g, block.b));
  let typical = max(block.a, 0.25) * tone.unitLight;
  // Protect unusually bright clusters and emission knots.
  let resolved = smoothstep(1.4 * typical, 4.0 * typical, flux);
  // A lone point contributes about 0.0045 at the peak of the normalized
  // density kernel. Only reconstruct a field where neighbors support it.
  let support = smoothstep(0.005, 0.023, density);
  let fraction = tone.starlight * support * (1.0 - 0.8 * resolved) / (1.0 + 0.65 * density);
  let light = block.rgb * fraction;
  return Layers(vec4f(light * (1.0 - broad), fraction), vec4f(light * broad, 0));
}
`;

const toneCode = /* wgsl */ `
${fullscreen}
${toneUniform}
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> tone: Tone;
// how many pixels fall in each quarter-stop of brightness, for auto exposure
@group(0) @binding(4) var<storage, read_write> histogram: array<atomic<u32>, ${BINS}>;

@group(0) @binding(5) var narrow: texture_2d<f32>;
@group(0) @binding(6) var wide: texture_2d<f32>;

// A gentle contrast curve followed by a shoulder with matching slope.
// Super-white knots retain gradation instead of hitting a hard cutoff.
fn printLight(x: f32) -> f32 {
  let y = x * (0.90 + 0.18 * smoothstep(0.0, 0.5, x));
  if (y <= 0.5) { return y; }
  return 1.0 - 0.5 * exp(-2.0 * (y - 0.5));
}

fn srgb(linear: vec3f) -> vec3f {
  return select(12.92 * linear, 1.055 * pow(linear, vec3f(1.0 / 2.4)) - 0.055,
                linear > vec3f(0.0031308));
}

@fragment
fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let uv = p.xy / (2.0 * vec2f(textureDimensions(glow)));
  // a small tent filter turns one-pixel stars into soft dots
  let at = vec2i(p.xy);
  var c = vec3f(0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let w = f32((2 - abs(dx)) * (2 - abs(dy))) / 16.0;
      let source = at + vec2i(dx, dy);
      var fraction = 0.0;
      if (tone.starlight > 0.0) {
        fraction = textureLoad(narrow, source / 2, 0).a;
      }
      c += textureLoad(hdr, source, 0).rgb * (w * (1.0 - fraction));
    }
  }
  if (tone.starlight > 0.0) {
    // Four bilinear taps give the narrow layer a soft, normalized tent.
    let offset = 0.5 / vec2f(textureDimensions(narrow));
    for (var y = -1; y <= 1; y += 2) {
      for (var x = -1; x <= 1; x += 2) {
        c += 0.25 * textureSampleLevel(narrow, samp, uv + vec2f(f32(x), f32(y)) * offset, 0.0).rgb;
      }
    }
    c += textureSampleLevel(wide, samp, uv, 0.0).rgb;
  }
  // Keep the glow of dense streams and star-forming knots, but avoid
  // giving every isolated tracer in the outskirts a visible round halo.
  let halo = textureSampleLevel(glow, samp, uv, 0.0).rgb;
  let intensity = dot(halo, vec3f(0.2126, 0.7152, 0.0722));
  c += halo * tone.bloom * (intensity / (intensity + 0.08 * tone.soft));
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
  let x = asinh(lum / tone.soft) / asinh(tone.white / tone.soft);
  if (tone.photographic > 0.5) {
    // Adjust channel ratios at constant luminance. Compress highlights
    // toward white only as they approach the display gamut.
    let ratios = pow(max(c / lum, vec3f(1e-6)), vec3f(tone.saturation));
    let tint = ratios / dot(ratios, vec3f(0.2126, 0.7152, 0.0722));
    let peak = max(1.0, max(tint.r, max(tint.g, tint.b)));
    // Reserve a little extra room for color in very bright, saturated
    // regions. Neutral light follows the unmodified luminance curve.
    let y = mix(printLight(x), printLight(x * peak) / peak, 0.25);
    let excess = y * (peak - 1.0);
    let headroom = max(1.0 - y, 1e-6);
    let scale = inverseSqrt(1.0 + (excess / headroom) * (excess / headroom));
    return vec4f(srgb(clamp(y * mix(vec3f(1.0), tint, scale), vec3f(0), vec3f(1))), 1);
  }
  // Original exposure for comparing the same encounter.
  let mappedLum = min(x, 1.0);
  var mapped = c * (mappedLum / lum);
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

  const dustModule = device.createShaderModule({code: dustCode});
  const minimum = {operation: 'min', srcFactor: 'one', dstFactor: 'one'};
  const heatPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: dustModule, entryPoint: 'vsHeat'},
    fragment: {
      module: dustModule,
      entryPoint: 'fsHeat',
      targets: [{format: hdrFormat, blend: add}],
    },
  });
  const boundsPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: dustModule, entryPoint: 'vs'},
    fragment: {
      module: dustModule,
      entryPoint: 'bounds',
      targets: [{format: 'rg16float', blend: {color: minimum, alpha: minimum}}],
    },
  });
  const dustPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: dustModule, entryPoint: 'vs'},
    fragment: {
      module: dustModule,
      entryPoint: 'fs',
      targets: Array(4).fill({format: hdrFormat, blend: add}),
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

  const splitModule = device.createShaderModule({code: splitCode});
  const splitPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: splitModule, entryPoint: 'vs'},
    fragment: {
      module: splitModule,
      entryPoint: 'fs',
      targets: [{format: hdrFormat}, {format: hdrFormat}],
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
  const viewBuf = uniform(128);
  const toneBuf = uniform(48);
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
  lit pixels pass sets the exposure reference, stable across changes in zoom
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
      // a screen-filling haze fades to black, but a scene with at least 70%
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
  const blurBufs = [uniform(16), uniform(16), uniform(16)];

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
  const storageBuffer = (data) => {
    const buf = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buf, 0, data);
    return buf;
  };
  const spectraInput = {
    binding: 8,
    resource: {buffer: storageBuffer(populationTable())},
  };
  const storageBuffers = [
    viewBuf,
    storageBuffer(skyPos),
    storageBuffer(skyColors),
  ];

  let hdr, glowA, glowB, bounds, blurGroups, toneGroup, skyGroup;
  let narrow, wide, splitGroup;
  let dust = [];
  let dustInputs, boundsGroup, heatGroup;
  let starGroup, nebulaGroup, dustGroup, groupsFor;

  const resize = (width, height) => {
    sampled = Math.ceil(width / 4) * Math.ceil(height / 4);
    for (const t of [hdr, glowA, glowB, bounds, ...dust, narrow, wide])
      t?.destroy();
    groupsFor = null;
    const tex = (w, h, format = hdrFormat) =>
      device.createTexture({
        size: [Math.max(1, w), Math.max(1, h)],
        format,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    hdr = tex(width, height);
    // At 36 bytes per sightline, cap the maps at about 144 MB on
    // high-DPI displays. Keep the stars at native resolution.
    const scale = Math.min(1, Math.sqrt(4e6 / (width * height)));
    const dw = Math.ceil(width * scale);
    const dh = Math.ceil(height * scale);
    bounds = tex(dw, dh, 'rg16float');
    dust = Array.from({length: 4}, () => tex(dw, dh));
    dustInputs = [bounds, ...dust].map((t, i) => ({
      binding: 3 + i,
      resource: t.createView(),
    }));
    // sky stars go through the same shader, though dust doesn't touch them
    skyGroup = device.createBindGroup({
      layout: skyPipeline.getBindGroupLayout(0),
      entries: [
        ...storageBuffers.map((buffer, binding) => ({
          binding,
          resource: {buffer},
        })),
        ...dustInputs,
        spectraInput,
      ],
    });
    const gw = Math.ceil(width / 2);
    const gh = Math.ceil(height / 2);
    glowA = tex(gw, gh);
    glowB = tex(gw, gh);
    narrow = tex(gw, gh);
    wide = tex(gw, gh);
    // across, from the full image into glowA (scale 2: a glow pixel covers
    // two image pixels), then down, from glowA into glowB
    device.queue.writeBuffer(blurBufs[0], 0, new Float32Array([2, 0, 2, 0]));
    device.queue.writeBuffer(blurBufs[1], 0, new Float32Array([0, 1, 1, 0]));
    device.queue.writeBuffer(blurBufs[2], 0, new Float32Array([1, 0, 1, 0]));
    blurGroups = [
      [hdr, blurBufs[0]],
      [glowA, blurBufs[1]],
      [wide, blurBufs[2]],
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
    const inputs = [
      {binding: 0, resource: hdr.createView()},
      {binding: 1, resource: glowB.createView()},
      {binding: 2, resource: sampler},
      {binding: 3, resource: {buffer: toneBuf}},
    ];
    splitGroup = device.createBindGroup({
      layout: splitPipeline.getBindGroupLayout(0),
      entries: inputs,
    });
    toneGroup = device.createBindGroup({
      layout: tonePipeline.getBindGroupLayout(0),
      entries: [
        ...inputs,
        {binding: 4, resource: {buffer: histogram}},
        {binding: 5, resource: narrow.createView()},
        {binding: 6, resource: wide.createView()},
      ],
    });
  };

  const pass = (
    encoder,
    target,
    pipeline,
    group,
    clear,
    clearValue = [0, 0, 0, 0],
  ) => {
    const p = encoder.beginRenderPass({
      colorAttachments: (Array.isArray(target) ? target : [target]).map(
        (t) => ({
          view: t.createView(),
          loadOp: clear ? 'clear' : 'load',
          clearValue,
          storeOp: 'store',
        }),
      ),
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
            ...dustInputs,
            spectraInput,
          ],
        }),
      );
      const cloudInputs = [...buffers, sim.acc].map((buffer, binding) => ({
        binding,
        resource: {buffer},
      }));
      heatGroup = device.createBindGroup({
        layout: heatPipeline.getBindGroupLayout(0),
        entries: cloudInputs,
      });
      boundsGroup = device.createBindGroup({
        layout: boundsPipeline.getBindGroupLayout(0),
        entries: cloudInputs,
      });
      dustGroup = device.createBindGroup({
        layout: dustPipeline.getBindGroupLayout(0),
        entries: [...cloudInputs, {binding: 4, resource: bounds.createView()}],
      });
    }
    const m = v.viewProj;
    const viewData = new Float32Array(32);
    viewData[28] = v.synthesis ? 1 : 0;
    viewData.set(m, 0);
    viewData.set([v.brightness, v.refDist, v.time, Number(v.photographic)], 16);
    // the view's rows are unit vectors, so the projection's scales are the
    // lengths of the first two rows; the origin's depth is its clip w
    viewData.set(
      [
        Math.hypot(m[0], m[4], m[8]),
        Math.hypot(m[1], m[5], m[9]),
        hdr.width,
        hdr.height,
        m[15],
        Number(v.dust),
        bounds.width,
        bounds.height,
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
        v.starlight,
        v.brightness * (v.refDist / m[15]) ** 2,
        v.saturation,
        Number(v.photographic),
      ]),
    );
    exposure.last = now;

    if (sim.pos && v.dust) {
      const drawClouds = (p) => {
        for (const [first, count] of sim.clouds) p.draw(6, count, 0, first);
        p.end();
      };
      drawClouds(
        pass(
          encoder,
          bounds,
          boundsPipeline,
          boundsGroup,
          true,
          [65504, 65504, 0, 0],
        ),
      );
      drawClouds(pass(encoder, dust, dustPipeline, dustGroup, true));
    }

    const stars = pass(
      encoder,
      hdr,
      v.thermal ? heatPipeline : starPipeline,
      sim.pos && (v.thermal ? heatGroup : starGroup),
      true,
    );
    if (sim.pos && v.thermal) {
      for (const [first, count] of sim.clouds) stars.draw(6, count, 0, first);
    } else if (sim.pos) {
      stars.draw(sim.count);
      stars.setPipeline(nebulaPipeline);
      stars.setBindGroup(0, nebulaGroup);
      for (const [first, count] of sim.clouds) stars.draw(6, count, 0, first);
    }
    stars.end();

    const blur = (target, group) => {
      const p = pass(encoder, target, blurPipeline, group, true);
      p.draw(3);
      p.end();
    };
    blur(glowA, blurGroups[0]);
    blur(glowB, blurGroups[1]);

    if (v.starlight > 0) {
      const split = pass(
        encoder,
        [narrow, wide],
        splitPipeline,
        splitGroup,
        true,
      );
      split.draw(3);
      split.end();
      // Reuse the bloom scratch texture and vertical pass.
      blur(glowA, blurGroups[2]);
      blur(wide, blurGroups[1]);
    }
    const screen = pass(
      encoder,
      context.getCurrentTexture(),
      tonePipeline,
      toneGroup,
      true,
    );
    screen.draw(3);
    if (!v.thermal) {
      screen.setPipeline(skyPipeline);
      screen.setBindGroup(0, skyGroup);
      screen.draw(SKY_STARS);
    }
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
