/*
Stars contribute to a sharp image and a continuous field. Projected
neighbor counts and covariance set the area and orientation of each
unresolved tracer's footprint. Compact sources stay sharp. Both components
share inverse-square falloff and are combined before bloom and tone mapping.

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

Far behind everything is a fixed sky at infinity, so it turns with the view
but never moves or gets closer: faint foreground stars, a band of fainter ones
like our own galaxy's plane, and small distant galaxies.
*/

import {kernelCode, makeReconstruction} from './reconstruction.js';
import {BOX} from './sim.js';
import {AGES, METALS, MAX_AGE, populationTable} from './populations.js';
import {KIND, MYR_PER_TIME, TRACER_MASS} from './galaxies.js';

// the top byte of a distant galaxy's color in the sky, and of a patch of
// the band's glow (stars have 255)
const SKY_GALAXY = 254;
const SKY_HAZE = 253;

// optical depth per unit of gas surface density (2×10¹¹ suns per (3 kpc)²)
const DUST = 1000;
// how wide a gas cloud's dust is drawn, in world units (150 pc)
const DUST_SIZE = 0.05;
// how wide a sparse cloud's dust may grow to fill gaps between clouds
const HOLE_FILL = 0.12;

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
  grid: f32,
  densityScale: f32,
  structured: f32,
  previousView: mat4x4f,
  elapsed: f32,
  // dust per gas mass, in units of the Milky Way's
  dustAmount: f32,
  associations: f32,
}
@group(0) @binding(0) var<uniform> view: View;
`;

// Fit the projected strain of the surrounding flow using the same eight
// cells as gravity. Subtract the mean before differentiating so uniform
// translation (even at a gas boundary) cannot stretch a cloud.
const flowCode = /* wgsl */ `
@group(0) @binding(9) var<storage, read> flowGrid: array<vec4i>;
struct Environment { density: f32, strain: vec2f, gradient: vec2f }
fn environment(p: vec3f) -> Environment {
  let n = i32(view.grid);
  let cell = ${2 * BOX}.0 / max(view.grid,1.0);
  let u = (p + ${BOX}.0) / cell - 0.5;
  let base = vec3i(floor(u));
  if (n == 0 || any(base < vec3i(0)) || any(base >= vec3i(n-1))) {
    return Environment(0.0, vec2f(0), vec2f(0));
  }
  let right = vec3f(view.viewProj[0].x,view.viewProj[1].x,view.viewProj[2].x) / view.focal.x;
  let up = vec3f(view.viewProj[0].y,view.viewProj[1].y,view.viewProj[2].y) / view.focal.y;
  var gas = vec3f(0);
  var dx = vec3f(0);
  var dy = vec3f(0);
  for (var k=0; k<8; k++) {
    let o = vec3i(k&1,(k>>1)&1,(k>>2)&1);
    let c = base + o;
    let m = vec4f(flowGrid[c.x+n*(c.y+n*c.z)]);
    let projected = vec3f(dot(m.xyz,right),dot(m.xyz,up),m.w);
    let w = select(1.0-fract(u),fract(u),o==vec3i(1));
    let grad = (2.0*vec3f(o)-1.0)*w.yzx*w.zxy;
    gas += projected * w.x*w.y*w.z;
    dx += projected * dot(grad,right);
    dy += projected * dot(grad,up);
  }
  let mean = gas.xy/max(gas.z,1.0);
  let a = (dx.xy-mean*dx.z)/(cell*max(gas.z,1.0));
  let b = (dy.xy-mean*dy.z)/(cell*max(gas.z,1.0));
  let gradient = vec2f(dx.z,dy.z)/max(gas.z,1.0);
  return Environment(gas.z*view.densityScale,vec2f(a.x-b.y,a.y+b.x),gradient);
}

// A traceless symmetric strain with unit determinant after adding the identity and normalizing.
// Cloud area and integrated optical depth survive the stretch.
fn stretch(q: vec2f, strain: vec2f, limit: f32) -> vec2f {
  let s = strain * (limit / (0.14+length(strain)));
  return (q + vec2f(s.x*q.x+s.y*q.y,s.y*q.x-s.x*q.y)) * inverseSqrt(1.0-dot(s,s));
}
// two uniform numbers in [0, 1) from a particle's index
fn hash2(i: u32) -> vec2f {
  var x = i * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  let y = x * 1664525u + 1013904223u;
  return vec2f(f32(x >> 8u), f32(y >> 8u)) / 16777216.0;
}

fn metals(packed: u32) -> f32 {
  return exp2(3.321928 * (1.5*f32((packed>>16u)&255u)/255.0 - 1.2));
}
`;

// Four RGBA16F attachments fit the standard 32-byte color limit. Each
// holds two (opacity, opacity × offset from layer center) pairs. Keeping
// offsets local avoids subtracting large depth moments in half precision.
const dustGrid = /* wgsl */ `
struct DustGrid { near: f32, step: f32 }
fn layers(bounds: vec2f) -> DustGrid {
  return DustGrid(bounds.x, max((-bounds.y - bounds.x) / 7.0, ${3 * DUST_SIZE}));
}
`;

const dustCode = /* wgsl */ `${viewCode}
${kernelCode}
${flowCode}
${dustGrid}
const HOLE_FILL = ${HOLE_FILL};
@group(0) @binding(4) var boundsMap: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var<storage, read> acc: array<vec4f>;

struct Blob {
  @builtin(position) position: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) tau: f32,
  // Stretch tensor and a stable offset into the noise lattice
  @location(3) @interpolate(flat) pattern: vec4f,
  @location(4) @interpolate(flat) structure: f32,
  @location(5) @interpolate(flat) spine: f32,
  @location(2) @interpolate(flat) depth: f32,
}

// Stretch the unit disk by I + S, S = [[a.x, a.y], [a.y, -a.x]], divided by
// √det, so its area (and so its integrated opacity) is unchanged. Its long
// axis is at half the angle of a.
fn streak(q: vec2f, a: vec2f) -> vec2f {
  return (q + vec2f(a.x*q.x+a.y*q.y,a.y*q.x-a.x*q.y)) * inverseSqrt(1.0-dot(a,a));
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
  var h = max(select(${DUST_SIZE},0.15,thermal), 1.5 * pixel);
  let q = CORNERS[v];
  var shape = q;
  var opacity = 1.0;
  if (!thermal && view.structured > 0.5) {
    let env = environment(pos[i].xyz);
    let k = kernelAt(clip);
    let radius = k.x * 2.0 * clip.w / (view.focal.y * view.pixels.y);
    // Clouds can fill gaps in a sparse lane, with a physical upper bound.
    // Synthetic sheets without a gas grid retain their analytic profile.
    if (view.grid > 0.0) { h = max(h,min(radius,HOLE_FILL)); }
    // Give coherent lanes more overlap length without spreading the
    // diffuse dust everywhere. The normalization below uses the new h.
    let lane = select(0.0,k.w,view.grid>0.0);
    h = max(h,min(HOLE_FILL,h*(1.0+0.55*lane)));
    let resolved = smoothstep(1.5,4.5,h/pixel);
    let shear = env.strain/(0.14+length(env.strain));
    // Sheared gas is drawn out into lanes along the gas's own elongation
    // (the projected cloud counts) and the flow's stretching axis.
    let toward = mix(shear,k.yz,0.6+0.22*lane);
    var a = 0.68*k.yz+0.32*shear;
    a /= max(1.0,length(a)/0.55);
    if (view.grid > 0.0) {
      // A weak or cancelling signal has no reliable direction. Ease out of
      // a round footprint instead of snapping straight to a 2:1 streak.
      let signal = length(toward);
      var stretchBy = 0.33*smoothstep(0.0,0.18,signal) + 0.6*signal;
      // never thinner than 1.2 dust texels: width = h √((1-s)/(1+s))
      let r = min(1.0,(1.2*pixel/h)*(1.2*pixel/h));
      stretchBy = min(min(stretchBy,0.78),(1.0-r)/(1.0+r));
      a = toward*(stretchBy/max(signal,1e-6));
    }
    a *= resolved;
    shape = streak(q,a);
    // The thinner inner strand needs at least one texel across its radius.
    let minor = h/pixel*sqrt((1.0-length(a))/(1.0+length(a)));
    out.spine = 0.58*lane*smoothstep(0.10,0.32,length(a))*smoothstep(2.5,5.0,minor);
    out.pattern = vec4f(a,hash2(i)*64.0);
    out.structure = select(0.0,resolved,view.grid>0.0);
    // Assume a constant fraction of metals in grains in cold gas.
    // Only the hottest gas (yellow in the gas view) stands in for grain
    // destruction: shocked gas in a merger is dense and cools fast, and
    // fading dust from 0.002 erased the lanes along bridges and overlaps.
    opacity = metals(colors[i]) * (1.0 - 0.9*smoothstep(0.006,0.03,pos[i].w));
  }
  out.position = clip + vec4f(shape * h * view.focal, 0, 0);
  out.q = q;
  // the cloud's mass (in acc.w) spread over the disk as (1 - r²)², whose
  // area is πh²/3
  out.tau = opacity * select(view.dustAmount,1.0,thermal) * ${DUST}.0 * acc[i].w * 3.0 / (3.14159265 * h * h);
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

// Continuous 3-D value noise sampled relative to the cloud center.
@group(0) @binding(5) var grains: texture_3d<f32>;
@group(0) @binding(6) var grainSampler: sampler;
fn cloudNoise(p: vec3f) -> f32 {
  let f = smoothstep(vec3f(0),vec3f(1),fract(p));
  let uv = (floor(p)+f+0.5)/vec3f(textureDimensions(grains));
  return textureSampleLevel(grains,grainSampler,uv,0).r-0.5;
}

// Compress noise coordinates along the stretch and vary faster across it.
// Using the tensor directly avoids a 180° texture flip when an axis turns
// through vertical (the two directions along a lane are equivalent).
fn grainOffset(q: vec2f, a: vec2f) -> vec3f {
  let s = vec2f(a.x*q.x+a.y*q.y,a.y*q.x-a.x*q.y);
  return vec3f(2.6*q-1.5*s,0);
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
  var modulation = 1.0;
  if (in.structure>0.0) {
    // Redistribute opacity around each ring. Four quarter-turns permute
    // the same weights, so their mean is exactly one for every cloud.
    let q = in.q;
    let t = vec2f(-q.y,q.x);
    let a = in.pattern.xy;
    let seed = vec3f(in.pattern.zw,in.pattern.z-in.pattern.w);
    let u = grainOffset(q,a);
    let v = grainOffset(t,a);
    let w = exp2(5.5*vec4f(cloudNoise(seed+u),cloudNoise(seed+v),
                          cloudNoise(seed-u),cloudNoise(seed-v)));
    modulation = mix(1.0,4.0*w.x/dot(w,vec4f(1)),in.structure);
  }
  // Concentrate part of a resolved cloud into a half-radius core.
  // Four times the peak compensates for one quarter of the area.
  let core = max(0.0,1.0-4.0*r2);
  let profile = mix((1.0-r2)*(1.0-r2),4.0*core*core,0.38*in.structure);
  var column = profile*modulation;
  if (in.spine > 0.0) {
    // Project onto the short axis without a half-angle or sign choice.
    // Divide width by 2.5 and multiply peak by 2.5 to conserve opacity.
    let a = normalize(in.pattern.xy);
    let q = in.q;
    let across2 = 0.5*(r2-dot(a,vec2f(q.x*q.x-q.y*q.y,2.0*q.x*q.y)));
    let strand = max(0.0,1.0-r2-5.25*max(0.0,across2));
    column = mix(column,2.5*strand*strand,in.spine);
  }
  let tau = in.tau * column;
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

// Pack half resolution on the left and 1/4, 1/8, 1/16 vertically
// on the right. Integer edges keep neighboring tiles isolated at odd sizes.
const atlasCode = /* wgsl */ `
fn tileOrigin(level: u32, base: vec2f) -> vec2f {
  let h = ceil(base.y*0.5);
  return array<vec2f,4>(vec2f(0),vec2f(base.x,0),vec2f(base.x,h),
                       vec2f(base.x,h+ceil(h*0.5)))[level];
}
fn atlasSize(base: vec2f) -> vec2f {
  return vec2f(base.x+ceil(base.x*0.5),max(base.y,ceil(base.y*0.5)+ceil(base.y*0.25)+ceil(base.y*0.125)));
}
`;

const starCode = /* wgsl */ `${viewCode}
${atlasCode}
${kernelCode}
${flowCode}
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
  vec3f(0.43, 0.62, 1.0),
  vec3f(0.50, 0.71, 1.0),
  vec3f(0.64, 0.80, 1.0),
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
  // False-color age separation at fixed pre-extinction luminance.
  // Keep a contribution from the synthesis table, including metallicity.
  let young = mix(vec3f(0.43,0.62,1.0),vec3f(0.68,0.82,1.0),smoothstep(8.0,220.0,age));
  let disk = mix(young,vec3f(0.95,0.96,1.0),smoothstep(200.0,1250.0,age));
  let warm = mix(disk,vec3f(1.0,0.73,0.38),smoothstep(1100.0,7200.0,age));
  return mix(rgb,recolor(rgb,warm),0.84);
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
little Hβ and [O III] blue): drawn around each stellar association, as bright in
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
@group(0) @binding(4) var dustPairs: texture_2d_array<f32>;
@group(0) @binding(5) var cumulative: texture_2d<f32>;

fn throughDust(pixel: vec2f, depth: f32) -> vec3f {
  if (view.dustEnabled < 0.5) { return vec3f(1); }
  let at = vec2i(pixel * view.dustPixels / view.pixels);
  if (any(at < vec2i(0)) || any(at >= vec2i(view.dustPixels))) { return vec3f(1); }
  let bounds = textureLoad(boundsMap, at, 0).xy;
  if (bounds.x > -bounds.y || depth < bounds.x - 0.3) { return vec3f(1); }
  let prefix = textureLoad(cumulative,at,0);
  var tau = prefix.w;
  if (depth < -bounds.y + 0.3) {
    let grid = layers(bounds);
    // Use the prefix for foreground pairs. Resolve the nearest four
    // layers individually so split clouds retain their sub-layer depths.
    let z = (depth-grid.near)/grid.step;
    let pair = i32(clamp(floor((z-0.5)*0.5),0.0,2.0));
    let a = textureLoad(dustPairs,at,pair,0);
    let b = textureLoad(dustPairs,at,pair+1,0);
    let weight = vec4f(a.xz,b.xz);
    let offset = vec4f(a.yw,b.yw)/max(weight,vec4f(1e-7));
    let delta = (z-f32(2*pair)-vec4f(0,1,2,3)-offset)*grid.step;
    // Limit the transition to half the minimum layer spacing so a
    // change of pair never drops a partly obscuring layer.
    let partial = smoothstep(vec4f(-${1.5 * DUST_SIZE}),vec4f(${1.5 * DUST_SIZE}),delta);
    tau = vec3f(0,prefix.xy)[pair]+dot(weight,partial);
  }
  return exp(-tau*vec3f(0.75,1.0,1.3));
}

struct Dot {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
  @location(1) resolved: f32,
}

fn starLight(i: u32, point: bool) -> Dot {
  let star = pos[i];
  let packed = colors[i];
  let kind = packed >> 24u;
  var out: Dot;
  out.position = vec4f(2,2,2,1);
  if (kind != ${KIND.old}u && kind != ${KIND.young}u) { return out; }
  let clip = view.viewProj * vec4f(star.xyz,1);
  if (clip.w < 0.05 || any(abs(clip.xy) > vec2f(clip.w))) { return out; }
  out.position = vec4f(clip.xy, 0, clip.w);
  let falloff = view.refDist / clip.w;
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * view.pixels;
  var through = vec3f(1);
  if(point) { through = throughDust(pixel, clip.w - view.origin); }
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
        color = recolor(color, mix(vec3f(1.0, 0.73, 0.38), vec3f(1.0, 0.92, 0.82), tint));
      }
    }
    // Keep the bright tail of the tracer luminosity distribution sharp.
    out.resolved = smoothstep(2.1,3.7,star.w);
    out.color = color * star.w * view.brightness * falloff * falloff * through;
    return out;
  }
  // young stars keep their birth time in w and their brightness in the low bits
  let age = (view.time - star.w) * MYR_PER_TIME;
  let weight = f32(packed & 0xffffu) / 4096.0;
  out.resolved = max(smoothstep(1.8,3.5,weight),0.38*(1.0-smoothstep(8.0,150.0,age)));
  let own = weight * view.brightness * falloff * falloff;
  if (view.synthesis > 0.5) {
    // Equal numbers of old and young disk tracers. 15% already formed.
    out.color = stellarLight(age,packed) * (0.2 / (0.8*0.85)) * own * through;
  } else {
    out.color = clusterColor(age) * clusterFade(age) * YOUNG_LIGHT * own * through;
  }
  return out;
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> Dot {
  return starLight(i,true);
}

@group(0) @binding(11) var<storage,read> velocity: array<vec4f>;
struct Field {
  @builtin(position) position: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) light: vec3f,
  @location(2) @interpolate(flat) depth: f32,
  @location(3) @interpolate(flat) tile: vec3f,
  @location(4) @interpolate(flat) motion: vec3f,
}
@vertex fn vsField(@builtin(vertex_index) v: u32,@builtin(instance_index) i: u32) -> Field {
  var out: Field;
  let star = starLight(i,false);
  let clip = star.position;
  out.position = vec4f(2,2,2,1);
  if(clip.z > 1.0 || star.resolved >= 1.0) { return out; }
  let k = kernelAt(clip);
  let q = vec2f(f32(v&1u),f32(v>>1u))*2.0-1.0;
  let limit = min(224.0,max(5.0,0.14*min(view.pixels.x,view.pixels.y)));
  var radius = clamp(k.x,4.0,limit);
  // A newborn association is still compact even far from the disk.
  // Gradually let its light join the surrounding stellar population.
  if (colors[i] >> 24u == ${KIND.young}u) {
    let age = (view.time-pos[i].w)*MYR_PER_TIME;
    let association = clamp(0.045*view.focal.y*view.pixels.y/(2.0*clip.w),4.0,12.0);
    radius = mix(min(radius,association),radius,smoothstep(30.0,205.0,age));
  } else if (view.synthesis > 0.5) {
    // Equal tracer counts need not imply equal light. Spread unusually
    // luminous unresolved populations over more area at fixed total flux.
    let lum = dot(star.color,vec3f(0.2126,0.7152,0.0722));
    let relative = lum / max(1e-8,view.brightness*pow(view.refDist/clip.w,2.0));
    radius = min(limit,radius*sqrt(clamp(relative,1.0,2.0)));
  }
  let shape = ellipse(q,k.yz*smoothstep(4.0,12.0,radius));
  // Stratify the continuous LOD blend across tracers. A fixed hash of
  // the particle ID keeps the choice stable without drawing a second quad.
  let lod = clamp(log2(radius/9.0),0.0,3.0);
  let phase = f32((i*2654435769u)>>8u)/16777216.0;
  let level = min(3u,u32(lod+phase));
  let spacing = f32(2u<<level);
  let base = ceil(0.5*view.pixels);
  let origin = tileOrigin(level,base);
  let pixel = (clip.xy/clip.w*0.5+0.5)*view.pixels+shape*radius;
  let raster = vec2f(pixel.x,view.pixels.y-pixel.y);
  let uv = (origin+raster/spacing)/atlasSize(base);
  out.position = vec4f((uv-0.5)*vec2f(2,-2),0,1);
  out.tile = vec3f(origin,spacing);
  out.q = q;
  out.depth = clip.w-view.origin;
  // The integrator drifts by the stored velocity. Backtrack to the
  // previous view in half-resolution pixels (approximate for batched steps).
  if (view.elapsed > 0.0) {
    let old = view.previousView*vec4f(pos[i].xyz-velocity[i].xyz*view.elapsed,1);
    let delta = (old.xy/max(old.w,0.05)-clip.xy/clip.w)*view.pixels*vec2f(0.25,-0.25);
    let newborn = colors[i]>>24u == ${KIND.young}u && pos[i].w >= view.time-view.elapsed;
    let valid = !newborn && old.w>0.05 && dot(delta,delta)<1024.0;
    out.motion = select(vec3f(0,0,1024),vec3f(delta,dot(delta,delta)),valid);
  }
  // Unit-area biweight kernel normalized in full-resolution pixel units.
  out.light = star.color*(1.0-star.resolved)*(3.0/(3.14159265*radius*radius));
  return out;
}
struct SampleField { @location(0) light: vec4f, @location(1) moments: vec4f }
@fragment fn fsField(in: Field) -> SampleField {
  let w = 1.0-dot(in.q,in.q);
  if(w<=0.0) { discard; }
  // Extinction belongs to the destination sightline, at the source depth.
  let local = in.position.xy-in.tile.xy;
  if(any(local<vec2f(0)) || any(local>=ceil(view.pixels/in.tile.z))) {discard;}
  let pixel = min(local*in.tile.z,view.pixels-0.5);
  let light = in.light*w*w*throughDust(pixel,in.depth);
  let weight = dot(light,vec3f(0.2126,0.7152,0.0722));
  return SampleField(vec4f(light,0),vec4f(in.motion,1)*weight);
}

struct Glow {
  @builtin(position) position: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) color: vec3f,
  @location(2) @interpolate(flat) depth: f32,
  @location(3) @interpolate(flat) gas: vec3f,
  @location(4) @interpolate(flat) rim: vec4f,
  @location(5) @interpolate(flat) gradient: vec2f,
}

const CORNERS = array<vec2f, 6>(
  vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1),
  vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1),
);

// Each association follows its brightest member. The simpler gas view
// uses one light per spent cloud, as do scenes without member data.
@group(0) @binding(12) var<storage,read> groups: array<vec2u>;
@vertex
fn vsNebula(@builtin(vertex_index) v: u32, @builtin(instance_index) index: u32) -> Glow {
  var out: Glow;
  out.position = vec4f(2, 2, 2, 1);
  var i = index;
  let grouped = view.associations > 0.5;
  if (grouped) { i = groups[index].x; }
  let packed = colors[i];
  if (packed >> 24u != select(${KIND.spent}u,${KIND.young}u,grouped)) { return out; }
  let cloud = pos[i];
  var weight = f32(packed & 0xffffu)/256.0;
  if (grouped) { weight = f32(groups[index].y)/4096.0; }
  let age = (view.time - cloud.w) * MYR_PER_TIME;
  if (age < 0.0 || age >= NEBULA_LIFE) { return out; }
  let clip = view.viewProj * vec4f(cloud.xyz, 1);
  if (clip.w < 0.05) { return out; }
  // how wide a pixel is at this depth, in world units
  let pixel = 2.0 * clip.w / (view.focal.y * view.pixels.y);
  let q = CORNERS[v];
  var radius = NEBULA_START + NEBULA_GROWTH * age;
  var shape = q;
  if (view.structured > 0.5) {
    let env = environment(cloud.xyz);
    let dense = env.density / (0.001 + env.density);
    // Smaller groups ionize smaller volumes. The surrounding density
    // slows the apparent growth of each expanding shell.
    if (grouped) { radius *= clamp(pow(weight/8.0,1.0/3.0),0.45,1.3); }
    radius *= mix(1.85,1.05,dense);
    let seed = hash2(i)*6.2831853;
    out.rim = vec4f(cos(seed.x),sin(seed.x),cos(seed.y),smoothstep(2.0,6.0,radius/pixel));
    out.gradient = env.gradient/(0.5+length(env.gradient));
    shape = stretch(q,env.strain,0.4*smoothstep(1.5,5.0,radius/pixel));
    let excitation = (1.0-smoothstep(1.0,7.0,age))/(1.0+metals(packed));
    out.gas = vec3f(smoothstep(0.0,6.0,age),excitation,dense);
  }
  let h = max(radius, 1.5*pixel);
  out.position = clip + vec4f(shape * h * view.focal, 0, 0);
  out.q = q;
  let falloff = view.refDist / clip.w;
  var ionizing = 1.0 - age / NEBULA_LIFE;
  if (view.synthesis > 0.5) {
    ionizing = population(age,packed).w * (1.0-smoothstep(9.0,NEBULA_LIFE,age));
  }
  let light = weight * NEBULA_LIGHT * ionizing;
  // spread as (1 - r²) over the disk, whose pixels number π (h / pixel)²
  let spread = 2.0 / (3.14159265 * (h / pixel) * (h / pixel));
  let emission = select(NEBULA, recolor(NEBULA, vec3f(1.0, 0.065, 0.24)), view.photographic > 0.5);
  out.color = emission * light * spread * view.brightness * falloff * falloff;
  out.depth = clip.w - view.origin;
  return out;
}

// Preserve a separate image of compact sources even where they overlap
// the unresolved field. The first attachment always carries total light.
struct Sources {
  @location(0) total: vec4f,
  @location(1) compact: vec4f,
}
@fragment
fn fsNebula(in: Glow) -> Sources {
  let r2 = dot(in.q, in.q);
  if (r2 >= 1.0) { discard; }
  var light = in.color * (1.0-r2);
  if (view.structured > 0.5) {
    // Projected profiles each integrate to pi/2 on the unit disk.
    let core = 1.5*(1.0-r2)*(1.0-r2);
    // Move hydrogen into an expanding rim. Both radial profiles integrate
    // to pi/2. Opposite arcs trade brightness, preserving that integral.
    // Brighten the front facing denser gas. Smaller ripples vary per
    // association and fade away when the shell becomes unresolved.
    let axis = in.rim.xy;
    let q = vec2f(dot(in.q,axis),dot(in.q,vec2f(-axis.y,axis.x)));
    let ripple = sin(dot(q,vec2f(4,2))) + 0.8*in.rim.z*sin(dot(q,vec2f(-3,8)))
               + 0.4*sin(dot(q,vec2f(13,-5)));
    let arcs = 1.0+0.95*tanh(3.0*dot(in.q,in.gradient)+ripple)*in.rim.w;
    let shell = mix(3.0*r2,10.0*r2*r2*r2,in.gas.x)*(1.0-r2)*arcs;
    let hydrogen = mix(1.0-r2,shell,0.22+0.63*in.gas.x);
    let oxygen = 0.33*in.gas.y;
    let reflection = 0.11*in.gas.z;
    let balmer = vec3f(1.0,0.045,0.19)*(1.0-oxygen-reflection);
    let oiii = vec3f(0.04,0.85,1.0)*oxygen;
    let reflected = vec3f(0.22,0.46,1.0)*reflection;
    let lines = balmer*hydrogen + oiii*core + reflected*shell;
    let tint = balmer + oiii + reflected;
    let y = vec3f(0.2126,0.7152,0.0722);
    light = lines * (dot(in.color,y)/dot(tint,y));
  }
  if (view.photographic > 0.5) {
    let red = vec3f(1.0,0.055,0.19);
    let cyan = vec3f(0.50,0.86,0.9);
    let tint = mix(red,cyan,smoothstep(0.18,0.58,in.gas.y)*(1.0-r2));
    light = 2.6*mix(light,recolor(light,tint),0.85);
  }
  let emission = vec4f(light * throughDust(in.position.xy, in.depth), 0);
  return Sources(emission,emission);
}

@fragment
fn fs(in: Dot) -> Sources {
  return Sources(vec4f(in.color, 1),vec4f(in.color*in.resolved,0));
}

// A separate optical footprint for foreground stars. Only the brightest
// have visible diffraction spikes. They never enter the exposure meter.
struct Sky {
  @builtin(position) position: vec4f,
  @location(0) offset: vec2f,
  @location(1) color: vec3f,
  @location(2) strength: f32,
  // distant galaxies: bulge share, or 0 for a star
  @location(3) @interpolate(flat) galaxy: f32,
}
@vertex
fn vsSky(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Sky {
  var out: Sky;
  out.position = vec4f(2,2,2,1);
  let clip = view.viewProj * vec4f(pos[i].xyz,0);
  if (clip.w < 0.05) { return out; }
  let flux = -pos[i].w;
  let packed = colors[i];
  if (packed >> 24u == ${SKY_HAZE}u) {
    // a soft patch, its size an angle, so it turns with the sky
    let h = vec4f(unpack4x8unorm(packed ^ (i * 2654435769u)));
    let radius = (0.04 + 0.08 * h.x) * 0.5 * view.focal.y * view.pixels.y;
    let q = CORNERS[v];
    out.position = vec4f(clip.xy + 2.0*q*radius*clip.w/view.pixels,0,clip.w);
    out.offset = q;
    out.galaxy = -1.0;
    out.color = mix(vec3f(0.8,0.85,1.0),vec3f(1.0,0.86,0.7),h.y) * flux;
    return out;
  }
  if (packed >> 24u == ${SKY_GALAXY}u) {
    // radius in pixels, axis ratio, angle and bulge from the low bits
    let h = vec4f(unpack4x8unorm(packed ^ (i * 2654435769u)));
    let radius = 5.0 + 14.0 * h.x * h.x;
    let shape = vec2f(radius, radius * (0.2 + 0.8 * h.y));
    let a = 6.2832 * h.z;
    let q = CORNERS[v];
    let d = mat2x2f(cos(a), sin(a), -sin(a), cos(a)) * (q * shape);
    out.position = vec4f(clip.xy + 2.0*d*clip.w/view.pixels,0,clip.w);
    out.offset = q;
    out.galaxy = 0.1 + 0.6 * h.w;
    out.color = mix(vec3f(0.75,0.85,1.0),vec3f(1.0,0.82,0.6),h.w) * flux;
    return out;
  }
  let bright = smoothstep(0.056,0.064,flux)*view.photographic;
  let d = CORNERS[v]*(2.0+20.0*bright);
  out.position = vec4f(clip.xy + 2.0*d*clip.w/view.pixels,0,clip.w);
  out.offset = d;
  out.color = unpack4x8unorm(colors[i]).rgb*flux*(1.0+bright*16.0);
  out.strength = bright;
  return out;
}
@fragment
fn fsSky(in: Sky) -> @location(0) vec4f {
  if (in.galaxy < 0.0) {
    let r2 = dot(in.offset,in.offset);
    let light = in.color*exp(-3.0*r2)*max(0.0,1.0-r2);
    // Patches overlap, so add them as light, not gamma-encoded values,
    // which would sum to gray. 16 is the encoding's slope at the band's
    // typical brightness, about 0.006 of white.
    return vec4f(light*select(16.0,1.0,EXTENDED),0);
  }
  if (in.galaxy > 0.0) {
    let r2 = dot(in.offset,in.offset);
    if (r2 >= 1.0) { discard; }
    let r = sqrt(r2);
    let disk = exp(-4.0*r) * (1.0-r2);
    let bulge = exp(-40.0*r2);
    let light = in.color*mix(disk,3.0*bulge,in.galaxy);
    return vec4f(select(pow(light,vec3f(1.0/2.2)),light,EXTENDED),0);
  }
  let d = abs(in.offset);
  let r2 = dot(d,d);
  let axis = min(d.x,d.y);
  let spikes = 0.09*exp(-2.0*axis*axis - 0.16*sqrt(r2));
  let core = exp(-r2/(0.55+1.1*in.strength));
  // fades out before the edge of its square
  let size = 2.0 + 20.0*in.strength;
  let edge = 1.0 - smoothstep(0.55*size, size, max(d.x,d.y));
  let light = in.color*(core+in.strength*(spikes+0.18/(1.0+r2))*edge);
  return vec4f(select(pow(light,vec3f(1.0/2.2)),light,EXTENDED),0);
}
`;

const fullscreen = /* wgsl */ `
@vertex
fn vs(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
  return vec4f(p * 2.0 - 1.0, 0, 1);
}
`;

// Prefix sums at the ends of layer pairs, shared by every source on a ray.
const prefixCode = /* wgsl */ `
${fullscreen}
@group(0) @binding(0) var pairs: texture_2d_array<f32>;
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = vec2i(p.xy);
  let a = textureLoad(pairs,at,0,0).xz;
  let b = textureLoad(pairs,at,1,0).xz;
  let c = textureLoad(pairs,at,2,0).xz;
  let d = textureLoad(pairs,at,3,0).xz;
  let ab = a+b;
  let abc = ab+c;
  let allPairs = abc+d;
  return vec4f(a.x+ a.y,ab.x+ab.y,abc.x+abc.y,allPairs.x+allPairs.y);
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
  // galaxy light fades in from black at the start (sky stars don't)
  reveal: f32,
  saturation: f32,
  photographic: f32,
  persistence: f32,
}
`;

// Combine the two populations for the telescope pass, keeping the
// reconstructed field separate for the sharp, full-resolution image.
const combineCode = /* wgsl */ `
${fullscreen}
${toneUniform}
@group(0) @binding(0) var field: texture_2d<f32>;
@group(0) @binding(1) var history: texture_2d<f32>;
@group(0) @binding(2) var hdr: texture_2d<f32>;
@group(0) @binding(3) var compact: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var<uniform> tone: Tone;
${atlasCode}
@group(0) @binding(6) var motion: texture_2d<f32>;
fn levelUV(p: vec2f, level: u32, base: vec2f) -> vec2f {
  let scale = f32(1u<<level);
  let local = clamp(p/scale,vec2f(0.5),ceil(base/scale)-0.5);
  let uv = (tileOrigin(level,base)+local)/vec2f(textureDimensions(field));
  return uv;
}
struct Combined { @location(0) light: vec4f, @location(1) total: vec4f }
@fragment fn fs(@builtin(position) p: vec4f) -> Combined {
  let at = vec2i(p.xy);
  let uv = 2.0*p.xy/vec2f(textureDimensions(hdr));
  let raw = textureSampleLevel(hdr,samp,uv,0).rgb;
  var light = vec3f(0);
  if(tone.starlight > 0.0) {
    let base = vec2f(textureDimensions(history));
    let uv1 = levelUV(p.xy,1u,base);
    let uv2 = levelUV(p.xy,2u,base);
    let uv3 = levelUV(p.xy,3u,base);
    light = textureLoad(field,at,0).rgb + textureSampleLevel(field,samp,uv1,0).rgb
          + textureSampleLevel(field,samp,uv2,0).rgb + textureSampleLevel(field,samp,uv3,0).rgb;
    if(tone.persistence>0.0 && any(light>vec3f(0))) {
      let m = textureLoad(motion,at,0) + textureSampleLevel(motion,samp,uv1,0)
            + textureSampleLevel(motion,samp,uv2,0) + textureSampleLevel(motion,samp,uv3,0);
      let mean = m.xyz/max(m.w,1e-7);
      let prior = p.xy+mean.xy;
      // Crossed streams cannot be represented by a single motion vector.
      let variance = max(0.0,mean.z-dot(mean.xy,mean.xy));
      if(m.w>1e-7 && variance<9.0 && all(prior>=vec2f(0.5)) && all(prior<=base-0.5)) {
        let prev = textureSampleLevel(history,samp,prior/base,0).rgb;
        let change = length(prev-light)/max(length(prev+light),1e-7);
        let confidence = (1.0-smoothstep(0.4,9.0,variance))*(1.0-smoothstep(0.08,0.32,change));
        // Limit trails when an obscuring lane or fresh cluster crosses the ray.
        light = mix(light,clamp(prev,0.75*light,1.25*light),tone.persistence*confidence);
      }
    }
  }
  let sharp = textureSampleLevel(compact,samp,uv,0).rgb;
  return Combined(vec4f(light,0),vec4f(mix(raw,sharp+light,tone.starlight),0));
}
`;

// Each level doubles the angular width of the telescope wings.
const reduceCode = /* wgsl */ `
${fullscreen}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment
fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let px = 1.0/vec2f(textureDimensions(src));
  let uv = 2.0*p.xy*px;
  var sum = vec4f(0);
  for (var y=-1;y<=1;y++) {
    for (var x=-1;x<=1;x++) {
      let w = f32((2-abs(x))*(2-abs(y)))/16.0;
      sum += w*textureSampleLevel(src,samp,uv+1.5*vec2f(f32(x),f32(y))*px,0);
    }
  }
  return sum;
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


@group(0) @binding(6) var wide: texture_2d<f32>;
@group(0) @binding(7) var compact: texture_2d<f32>;
@group(0) @binding(8) var nearWing: texture_2d<f32>;
@group(0) @binding(9) var midWing: texture_2d<f32>;
@group(0) @binding(10) var farWing: texture_2d<f32>;
@group(0) @binding(11) var outerWing: texture_2d<f32>;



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
  return vec4f(tone.reveal * toneMap(p).rgb, 1);
}

fn toneMap(p: vec4f) -> vec4f {
  let uv = p.xy / (2.0 * vec2f(textureDimensions(glow)));
  // a small tent filter turns one-pixel stars into soft dots
  let at = vec2i(p.xy);
  var c = vec3f(0);
  // Four bilinear samples give the same separable [1,2,1] tent.
  let size = vec2f(textureDimensions(hdr));
  for (var i=0u;i<4u;i++) {
    let tap = (vec2f(at)+vec2f(f32(i&1u),f32(i>>1u)))/size;
    let raw = textureSampleLevel(hdr,samp,tap,0).rgb;
    let sharp = textureSampleLevel(compact,samp,tap,0).rgb;
    c += 0.25*mix(raw,sharp,tone.starlight);
  }
  c += tone.starlight*textureSampleLevel(wide,samp,uv,0.0).rgb;
  // Keep the glow of dense streams and star-forming knots, but avoid
  // giving every isolated tracer in the outskirts a visible round halo.
  let halo = textureSampleLevel(glow, samp, uv, 0.0).rgb;
  let intensity = dot(halo, vec3f(0.2126, 0.7152, 0.0722));
  var contrast = 1.0;
  if (tone.photographic > 0.5) {
    let near = textureSampleLevel(nearWing,samp,uv,0).rgb;
    let mid = textureSampleLevel(midWing,samp,uv,0).rgb;
    let far = textureSampleLevel(farWing,samp,uv,0).rgb;
    let outer = textureSampleLevel(outerWing,samp,uv,0).rgb;
    let wings = 0.42*halo + 0.26*near + 0.17*mid + 0.10*far + 0.05*outer;
    let y = vec3f(0.2126,0.7152,0.0722);
    let floorLight = 0.07*tone.soft;
    let detail = (dot(c,y)+floorLight)/(dot(mid,y)+floorLight);
    contrast = clamp(pow(detail,0.18),0.67,1.52);
    c += tone.bloom*wings;
  } else {
    c += halo * tone.bloom * (intensity / (intensity + 0.08 * tone.soft));
  }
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
  let floorRatio = tone.black / lum;
  let fade = select(pow(floorRatio,4.0),0.25*floorRatio,tone.photographic>0.5);
  let lit = max(lum / (1.0 + fade), 1e-9);
  c *= lit / lum;
  lum = lit;

  // an asinh stretch, as astronomers use for color images (Lupton et al.
  // 2004): linear for faint light, logarithmic for bright, so a core a
  // thousand times brighter than the disk still shows its shape. It scales
  // all three channels alike, so colors keep their hue.
  let x = asinh(contrast * lum / tone.soft) / asinh(tone.white / tone.soft);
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
    let color = clamp(y * mix(vec3f(1.0), tint, scale), vec3f(0), vec3f(1));
    if (EXTENDED) { return vec4f(color*(1.0+2.2*smoothstep(0.68,1.45,x)),1); }
    return vec4f(srgb(color),1);
  }
  // Original exposure for comparing the same encounter.
  let mappedLum = min(x, 1.0);
  var mapped = c * (mappedLum / lum);
  let top = max(mapped.r, max(mapped.g, mapped.b));
  if (top > 1.0) {
    mapped = mix(vec3f(mappedLum), mapped, (1.0 - mappedLum) / (top - mappedLum));
  }
  return vec4f(select(pow(mapped, vec3f(1.0 / 2.2)),mapped,EXTENDED), 1);
}
`;

export const makeRenderer = (device, context, format) => {
  const hdrFormat = 'rgba16float';
  const add = {
    color: {srcFactor: 'one', dstFactor: 'one', operation: 'add'},
    alpha: {srcFactor: 'one', dstFactor: 'one', operation: 'add'},
  };

  const outputMode = `const EXTENDED = ${format === 'rgba16float'};\n`;
  const starModule = device.createShaderModule({code: outputMode + starCode});
  const starPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: starModule, entryPoint: 'vs'},
    fragment: {
      module: starModule,
      entryPoint: 'fs',
      targets: Array(2).fill({format: hdrFormat, blend: add}),
    },
    primitive: {topology: 'point-list'},
  });

  // A seeded, repeating lattice lets the texture unit interpolate the
  // eight corners of each octave instead of hashing them per fragment.
  const grainSize = 128;
  const grains = device.createTexture({
    size: [grainSize, grainSize, grainSize],
    dimension: '3d',
    format: 'r8unorm',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  });
  const noise = new Uint8Array(grainSize ** 3);
  let seed = 19;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  device.queue.writeTexture(
    {texture: grains},
    noise,
    {bytesPerRow: grainSize, rowsPerImage: grainSize},
    [grainSize, grainSize, grainSize],
  );
  const grainSampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    addressModeW: 'repeat',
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

  const prefixModule = device.createShaderModule({code: prefixCode});
  const prefixPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: prefixModule, entryPoint: 'vs'},
    fragment: {
      module: prefixModule,
      entryPoint: 'fs',
      targets: [{format: hdrFormat}],
    },
  });
  const nebulaPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: starModule, entryPoint: 'vsNebula'},
    fragment: {
      module: starModule,
      entryPoint: 'fsNebula',
      targets: Array(2).fill({format: hdrFormat, blend: add}),
    },
  });

  const skyPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: starModule, entryPoint: 'vsSky'},
    fragment: {
      module: starModule,
      entryPoint: 'fsSky',
      targets: [{format, blend: add}],
    },
  });

  const reduceModule = device.createShaderModule({code: reduceCode});
  const reducePipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: reduceModule, entryPoint: 'vs'},
    fragment: {
      module: reduceModule,
      entryPoint: 'fs',
      targets: [{format: hdrFormat}],
    },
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

  const fieldPipeline = device.createRenderPipeline({
    layout: 'auto',
    primitive: {topology: 'triangle-strip'},
    vertex: {module: starModule, entryPoint: 'vsField'},
    fragment: {
      module: starModule,
      entryPoint: 'fsField',
      targets: Array(2).fill({format: hdrFormat, blend: add}),
    },
  });
  const combineModule = device.createShaderModule({code: combineCode});
  const combinePipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {module: combineModule, entryPoint: 'vs'},
    fragment: {
      module: combineModule,
      entryPoint: 'fs',
      targets: Array(2).fill({format: hdrFormat}),
    },
  });
  const toneModule = device.createShaderModule({code: outputMode + toneCode});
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
  const viewBuf = uniform(208);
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
  // Gas heat and starlight have unrelated brightness scales. Keep their
  // histories separate even when G is pressed during a GPU readback.
  const makeExposure = () => ({
    measured: 0,
    goal: 0,
    white: 0,
    black: 0,
    blackGoal: 0,
    blackMeasured: 0,
    initialized: false,
    sampled: false,
    last: 0,
  });
  let starsExposure = makeExposure();
  let gasExposure = makeExposure();
  let exposure = starsExposure;
  // Both modes share one GPU readback buffer.
  let reading = false;
  // how many pixels the tone pass samples
  let sampled = 1;
  let measuring = false;
  const readHistogram = async (target, sampleCount) => {
    reading = true;
    try {
      await histogramRead.mapAsync(GPUMapMode.READ);
      const counts = new Uint32Array(histogramRead.getMappedRange().slice(0));
      histogramRead.unmap();
      const total = counts.reduce((a, b) => a + b, 0);
      // An empty gas view or a tiny canvas may never reach 50 samples.
      // Allow reveal with the default exposure, but keep trying to meter.
      target.sampled = true;
      if (total < 50) return;
      // the black point: the luminance 70% of the screen is darker than, so
      // a screen-filling haze fades to black, but a scene with at least 70%
      // of the screen empty, where that's zero, changes nothing
      let below = sampleCount - total;
      target.blackMeasured = 0;
      for (let b = 0; b < BINS && below < sampleCount * 0.7; b++) {
        below += counts[b];
        if (below >= sampleCount * 0.7)
          target.blackMeasured = 2 ** (b / 4 - BIN_LOW);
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
      target.measured = (bin + 1) / 4 - BIN_LOW;
      // the first reading is taken as is, rather than faded into
      if (!target.initialized) {
        target.initialized = true;
        target.blackGoal = target.black = target.blackMeasured;
        target.goal = target.white = target.measured;
      }
    } finally {
      reading = false;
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
  const reconstruction = makeReconstruction(
    device,
    viewCode,
    fullscreen,
    add,
    sampler,
  );
  let stellarInput, gasInput;

  // the sky: random directions, faint, in star colors from red to blue-white
  /*
  The sky, the same on every visit (its own seed): field stars in random
  directions, a band of fainter ones along a tilted great circle, clumped
  like the Milky Way's star clouds, and small distant galaxies, enough
  landmarks that the view's turning shows.
  */
  const FIELD_STARS = 14000;
  const BAND_STARS = 30000;
  const SKY_GALAXIES = 500;
  const BAND_HAZE = 4000;
  const SKY_STARS = FIELD_STARS + BAND_STARS + SKY_GALAXIES + BAND_HAZE;
  const skyPos = new Float32Array(SKY_STARS * 4);
  const skyColors = new Uint32Array(SKY_STARS);
  let skySeed = 7;
  const rand = () => {
    skySeed = (Math.imul(skySeed, 1664525) + 1013904223) >>> 0;
    return skySeed / 2 ** 32;
  };
  const gauss = () =>
    Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  // the band's plane, tilted across the starting views
  const tilt = 1.35;
  const toSky = (lon, lat) => {
    const [x, y, z] = [
      Math.cos(lat) * Math.cos(lon),
      Math.cos(lat) * Math.sin(lon),
      Math.sin(lat),
    ];
    return [
      x,
      y * Math.cos(tilt) - z * Math.sin(tilt),
      y * Math.sin(tilt) + z * Math.cos(tilt),
    ];
  };
  const starColor = (t) =>
    (255 | ((191 + 64 * t) << 8) | ((128 + 127 * t) << 16) | (255 << 24)) >>> 0;
  // where the band's star clouds are, and how wide
  const clouds = Array.from({length: 9}, () => [
    2 * Math.PI * rand(),
    0.15 + 0.35 * rand(),
  ]);
  for (let i = 0; i < SKY_STARS; i++) {
    let dir, light, color;
    if (i < FIELD_STARS) {
      dir = toSky(2 * Math.PI * rand(), Math.asin(2 * rand() - 1));
      // mostly very faint, a few brighter
      light = 0.006 + 0.054 * rand() ** 6;
      color = starColor(rand());
    } else if (i < FIELD_STARS + BAND_STARS) {
      // half in clouds, half spread along the whole band
      const [center, width] = clouds[Math.floor(rand() * clouds.length)];
      const lon =
        rand() < 0.5 ? center + width * gauss() : 2 * Math.PI * rand();
      dir = toSky(lon, 0.09 * gauss());
      light = 0.005 + 0.016 * rand() ** 3;
      color = starColor(0.3 + 0.7 * rand());
    } else if (i >= FIELD_STARS + BAND_STARS + SKY_GALAXIES) {
      // glow along the band, thickest in its star clouds
      const [center, width] = clouds[Math.floor(rand() * clouds.length)];
      const lon =
        rand() < 0.7 ? center + width * gauss() : 2 * Math.PI * rand();
      dir = toSky(lon, 0.06 * gauss());
      light = 0.0003 + 0.0004 * rand();
      color = (Math.floor(rand() * 2 ** 24) | (SKY_HAZE << 24)) >>> 0;
    } else {
      // away from the band, where real galaxies are seen
      let lat;
      do lat = Math.asin(2 * rand() - 1);
      while (Math.abs(lat) < 0.25);
      dir = toSky(2 * Math.PI * rand(), lat);
      // peak brightness of its middle
      light = 0.05 + 0.15 * rand() ** 2;
      color = (Math.floor(rand() * 2 ** 24) | (SKY_GALAXY << 24)) >>> 0;
    }
    skyPos.set([...dir, -light], i * 4);
    skyColors[i] = color;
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
  let combined, wide, combineGroup, scratch;
  let compact, history, previous, motion;
  let scales = [];
  let reductions = [];
  let dust, prefix, prefixGroup;
  let dustInputs, groupsFor;
  const flowGroups = new Map();

  const resize = (width, height) => {
    sampled = Math.ceil(width / 4) * Math.ceil(height / 4);
    for (const t of [
      hdr,
      glowA,
      glowB,
      bounds,
      dust,
      prefix,
      combined,
      scratch,
      wide,
      motion,
      compact,
      history,
      ...scales,
    ])
      t?.destroy();
    flowGroups.clear();
    const tex = (w, h, format = hdrFormat, extra = 0) =>
      device.createTexture({
        size: [Math.max(1, w), Math.max(1, h)],
        format,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.TEXTURE_BINDING |
          extra,
      });
    previous = null;
    hdr = tex(width, height);
    compact = tex(width, height);
    // At 44 bytes per sightline, cap the maps at about 176 MB on
    // high-DPI displays. Keep the stars at native resolution.
    const scale = Math.min(1, Math.sqrt(4e6 / (width * height)));
    const dw = Math.ceil(width * scale);
    const dh = Math.ceil(height * scale);
    bounds = tex(dw, dh, 'rg16float');
    dust = device.createTexture({
      size: [dw, dh, 4],
      format: hdrFormat,
      usage:
        GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    prefix = tex(dw, dh);
    prefixGroup = device.createBindGroup({
      layout: prefixPipeline.getBindGroupLayout(0),
      entries: [{binding: 0, resource: dust.createView()}],
    });
    dustInputs = [bounds, dust, prefix].map((t, i) => ({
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
      ],
    });
    const gw = Math.ceil(width / 2);
    const gh = Math.ceil(height / 2);
    glowA = tex(gw, gh, hdrFormat, GPUTextureUsage.COPY_SRC);
    history = tex(gw, gh, hdrFormat, GPUTextureUsage.COPY_DST);
    glowB = tex(gw, gh);
    combined = tex(gw, gh);
    scratch = tex(gw, gh);
    [stellarInput, gasInput] = reconstruction.resize(width, height);
    wide = tex(
      gw + Math.ceil(gw / 2),
      Math.max(gh, Math.ceil(gh / 2) + Math.ceil(gh / 4) + Math.ceil(gh / 8)),
    );
    motion = tex(wide.width, wide.height);
    scales = [];
    reductions = [];
    let src = glowB;
    for (let i = 0; i < 4; i++) {
      const target = tex(Math.ceil(src.width / 2), Math.ceil(src.height / 2));
      const group = device.createBindGroup({
        layout: reducePipeline.getBindGroupLayout(0),
        entries: [
          {binding: 0, resource: src.createView()},
          {binding: 1, resource: sampler},
        ],
      });
      reductions.push({target, group});
      scales.push(target);
      src = target;
    }
    device.queue.writeBuffer(blurBufs[0], 0, new Float32Array([1, 0, 1, 0]));
    device.queue.writeBuffer(blurBufs[1], 0, new Float32Array([0, 1, 1, 0]));
    blurGroups = [
      [combined, blurBufs[0]],
      [scratch, blurBufs[1]],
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
    combineGroup = device.createBindGroup({
      layout: combinePipeline.getBindGroupLayout(0),
      entries: [
        ...[wide, history, hdr, compact].map((t, binding) => ({
          binding,
          resource: t.createView(),
        })),
        {binding: 4, resource: sampler},
        {binding: 5, resource: {buffer: toneBuf}},
        {binding: 6, resource: motion.createView()},
      ],
    });
    toneGroup = device.createBindGroup({
      layout: tonePipeline.getBindGroupLayout(0),
      entries: [
        ...inputs,
        {binding: 4, resource: {buffer: histogram}},

        {binding: 6, resource: glowA.createView()},
        ...[compact, ...scales].map((t, i) => ({
          binding: i + 7,
          resource: t.createView(),
        })),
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
      flowGroups.clear();
    }
    // The simulation alternates between two flow grids. Synthetic test
    // scenes without a flow grid never sample this binding.
    const flow = sim.gasFlow ?? sim.pos;
    if (sim.pos && !flowGroups.has(flow)) {
      const flowInput = {binding: 9, resource: {buffer: flow}};
      const buffers = [viewBuf, sim.pos, sim.colors];
      const countGroup = reconstruction.inputs(buffers);
      const [starGroup, nebulaGroup, fieldGroup] = [
        starPipeline,
        nebulaPipeline,
        fieldPipeline,
      ].map((p) =>
        device.createBindGroup({
          layout: p.getBindGroupLayout(0),
          entries: [
            ...buffers.map((buffer, binding) => ({
              binding,
              resource: {buffer},
            })),
            ...dustInputs,
            ...(p === fieldPipeline
              ? [
                  stellarInput,
                  {binding: 11, resource: {buffer: sim.vel ?? sim.pos}},
                ]
              : []),
            spectraInput,
            ...(p === nebulaPipeline
              ? [
                  flowInput,
                  {
                    binding: 12,
                    resource: {buffer: sim.associations ?? sim.pos},
                  },
                ]
              : []),
          ],
        }),
      );
      const cloudInputs = [...buffers, sim.acc].map((buffer, binding) => ({
        binding,
        resource: {buffer},
      }));
      cloudInputs.push(flowInput, gasInput);
      const heatGroup = device.createBindGroup({
        layout: heatPipeline.getBindGroupLayout(0),
        entries: cloudInputs,
      });
      const boundsGroup = device.createBindGroup({
        layout: boundsPipeline.getBindGroupLayout(0),
        entries: cloudInputs,
      });
      const dustGroup = device.createBindGroup({
        layout: dustPipeline.getBindGroupLayout(0),
        entries: [
          ...cloudInputs,
          {binding: 4, resource: bounds.createView()},
          {binding: 5, resource: grains.createView()},
          {binding: 6, resource: grainSampler},
        ],
      });
      flowGroups.set(flow, {
        countGroup,
        fieldGroup,
        starGroup,
        nebulaGroup,
        heatGroup,
        boundsGroup,
        dustGroup,
      });
    }
    const {
      countGroup,
      fieldGroup,
      starGroup,
      nebulaGroup,
      heatGroup,
      boundsGroup,
      dustGroup,
    } = flowGroups.get(flow) ?? {};
    const m = v.viewProj;
    const viewData = new Float32Array(52);
    viewData.set(
      [
        Number(!!v.synthesis),
        sim.gasFlow ? sim.grid : 0,
        sim.gasDensityScale ?? 0,
        Number(!!v.structured),
      ],
      28,
    );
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

    const now = performance.now();
    const next = v.thermal ? gasExposure : starsExposure;
    const switched = exposure !== next;
    exposure = next;
    ease(Math.min(0.1, (now - (exposure.last || now)) / 1000));
    measuring =
      !reading && (switched || now - (exposure.measuredAt ?? -Infinity) > 250);
    if (measuring) {
      exposure.measuredAt = now;
      encoder.clearBuffer(histogram);
    }
    // Reproject short forward steps across both particle and camera motion.
    // A pause must converge to the exact snapshot, including after a scrub.
    const accumulate =
      !!sim.vel && v.photographic && v.starlight > 0 && !v.thermal;
    const key = [
      sim.pos,
      v.dust,
      v.dustAmount,
      v.structured,
      v.synthesis,
      v.starlight,
      v.brightness,
      sim.vel,
    ];
    const persistence =
      accumulate &&
      previous &&
      key.every((x, i) => previous.key[i] === x) &&
      v.time > previous.time &&
      v.time - previous.time < 0.5
        ? 0.72
        : 0;
    if (persistence) {
      viewData.set(previous.matrix, 32);
      viewData[48] = v.time - previous.time;
    }
    viewData[49] = v.dustAmount ?? 1;
    const grouped = !!(v.structured && sim.associationCount);
    viewData[50] = Number(grouped);
    device.queue.writeBuffer(viewBuf, 0, viewData);
    previous = accumulate
      ? {key, time: v.time, matrix: viewData.subarray(0, 16)}
      : null;
    // Until the first reading, a guess.
    const white = exposure.initialized ? 2 ** exposure.white : 4;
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
        v.reveal ?? 1,
        v.saturation,
        Number(v.photographic),
        persistence,
      ]),
    );
    exposure.last = now;

    if (sim.pos && (v.starlight > 0 || (v.dust && v.structured))) {
      reconstruction.draw(encoder, countGroup, sim);
    }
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
      const layers = encoder.beginRenderPass({
        colorAttachments: Array.from({length: 4}, (_, baseArrayLayer) => ({
          view: dust.createView({
            dimension: '2d',
            baseArrayLayer,
            arrayLayerCount: 1,
          }),
          loadOp: 'clear',
          storeOp: 'store',
        })),
      });
      layers.setPipeline(dustPipeline);
      layers.setBindGroup(0, dustGroup);
      drawClouds(layers);
      const sum = pass(encoder, prefix, prefixPipeline, prefixGroup, true);
      sum.draw(3);
      sum.end();
    }

    const stars = pass(
      encoder,
      v.thermal ? hdr : [hdr, compact],
      v.thermal ? heatPipeline : starPipeline,
      sim.pos && (v.thermal ? heatGroup : starGroup),
      true,
    );
    if (sim.pos && v.thermal) {
      for (const [first, count] of sim.clouds) stars.draw(6, count, 0, first);
    } else if (sim.pos) {
      for (const [start, n] of sim.starRanges ?? [[0, sim.count]])
        stars.draw(n, 1, start);
      stars.setPipeline(nebulaPipeline);
      stars.setBindGroup(0, nebulaGroup);
      if (grouped) stars.draw(6, sim.associationCount);
      else
        for (const [first, count] of sim.clouds) stars.draw(6, count, 0, first);
    }
    stars.end();

    const blur = (target, group) => {
      const p = pass(encoder, target, blurPipeline, group, true);
      p.draw(3);
      p.end();
    };
    if (v.starlight > 0) {
      const field = pass(
        encoder,
        [wide, motion],
        fieldPipeline,
        fieldGroup,
        true,
      );
      if (sim.pos)
        for (const [start, n] of sim.starRanges ?? [[0, sim.count]])
          field.draw(4, n, 0, start);
      field.end();
    }
    const combine = pass(
      encoder,
      [glowA, combined],
      combinePipeline,
      combineGroup,
      true,
    );
    combine.draw(3);
    combine.end();
    blur(scratch, blurGroups[0]);
    blur(glowB, blurGroups[1]);
    if (accumulate) {
      encoder.copyTextureToTexture({texture: glowA}, {texture: history}, [
        glowA.width,
        glowA.height,
      ]);
    }
    if (v.photographic) {
      for (const {target, group} of reductions) {
        const p = pass(encoder, target, reducePipeline, group, true);
        p.draw(3);
        p.end();
      }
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
      screen.draw(6, SKY_STARS);
    }
    screen.end();
    if (measuring)
      encoder.copyBufferToBuffer(histogram, 0, histogramRead, 0, BINS * 4);
  };

  // call after submitting the frame that draw() encoded
  const submitted = () => {
    if (measuring) return readHistogram(exposure, sampled);
  };

  const exposed = (thermal = false) =>
    !!(thermal ? gasExposure : starsExposure).sampled;
  // A pending GPU readback still targets its old object and cannot
  // accidentally reveal a replacement scene.
  const resetExposure = () => {
    starsExposure = makeExposure();
    gasExposure = makeExposure();
    previous = null;
  };
  return {resize, draw, submitted, exposed, resetExposure};
};
