import {DA, DB} from './chemistry.js';

// Gray-Scott on the surface of a solid body that grows wherever there's B, on WebGPU.
//
// The body is a phase field on an N³ grid: phi is 1 inside, 0 outside, and falls from one to the
// other over a few cells. The chemistry only matters in that thin shell: each neighbor counts in
// proportion to phi (1 - phi), which is largest right at the surface, so A and B spread along it
// and not through it. Where there's enough B, the surface moves outward. That's the whole rule.
// Growth stretches the surface, which makes room for the pattern to keep dividing.

// Patterns are drawn finer than Pearson's by slowing both diffusions by the same factor, so more
// of them fit around the body.
const DIFFUSION = 0.55;
// How fast the surface is held to its shape. This also smooths away sharp edges.
const HOLD = 0.01;
// The surface grows where B is above this.
const GROW_ABOVE = 0.15;
// How fast wounds grow back.
const HEAL = 0.012;
// After this many steps, the list of blocks to simulate and the texture are updated. The surface
// can't move far in that time. It has to be even, so that it ends in the first of the two buffers.
const BATCH = 8;
// How far away other parts of the body crowd a spot, as a fraction of the grid. It sets the size
// of the lobes. The pattern's size is fixed in cells, so on a finer grid each lobe carries more
// of it.
const CROWD_REACH = 0.047;
// Each frame is drawn at this fraction of the picture's width and height.
const DRAWN = 0.5;
// Radius of the ball it starts from, in cells. On much smaller ones, waves run into themselves
// and die out.
const START_RADIUS = 23;
const BLOBS = 16;
const FLOATS = 28 + BLOBS * 4;

const shared = (n) => `
const N = ${n};
const M = ${n / 4}; // blocks of 4x4x4 cells along each side
struct Params {
  f: f32, k: f32, grow: f32, crowding: f32,
  eye: vec4f, forward: vec4f, right: vec4f, up: vec4f, // up.w: how zoomed in the lens is
  brush: vec4f, // where on the screen (xy) and radius (w)
  brushMode: f32, start: f32, unused: vec2f,
  blobs: array<vec4f, ${BLOBS}>,
}
@group(0) @binding(0) var<uniform> u: Params;
// A cell is A, B, phi, and 1 if it was cut out of the body, packed into 16 bits each.
fn unpack(c: vec2u) -> vec4f { return vec4f(unpack2x16unorm(c.x), unpack2x16unorm(c.y)); }
fn pack(s: vec4f) -> vec2u { return vec2u(pack2x16unorm(s.xy), pack2x16unorm(s.zw)); }
// Cells in the same block sit together in memory.
fn index(p: vec3i) -> i32 {
  let b = p >> vec3u(2u);
  let c = p & vec3i(3);
  return 64 * (b.x + M * (b.y + M * b.z)) + c.x + 4 * (c.y + 4 * c.z);
}
fn blockAt(b: u32) -> vec3i { return 4 * vec3i(i32(b) % M, (i32(b) / M) % M, i32(b) / (M * M)); }
// phi across a surface that's d cells away, cut off so that space far from the body is exactly 0
fn profile(d: f32) -> f32 {
  let phi = 1.0 / (1.0 + exp(d));
  return select(select(phi, 0.0, phi < 0.02), 1.0, phi > 0.985);
}
// The texture holds phi in two 8-bit channels, coarse and fine, then B, then how crowded it is.
// Blending texels is linear, so the two halves of phi still add up.
fn toTexel(phi: f32, b: f32, crowd: f32) -> vec4f {
  let c = floor(phi * 255.0) / 255.0;
  return vec4f(c, (phi - c) * 255.0, b, crowd);
}
fn toPhi(t: vec4f) -> f32 { return t.x + t.y / 255.0; }
// Blocks are dispatched as rows of 256 groups, since one dispatch can only be 65535 groups wide.
struct Counts { blocks: u32, rows: u32, radius: u32, b: u32 }
struct Counters { blocks: atomic<u32>, rows: atomic<u32>, radius: atomic<u32>, b: atomic<u32> }
`;

const startShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read_write> a: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> b: array<vec2u>;
@group(0) @binding(3) var texture: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id) - f32(N) / 2.0;
  var s = vec4f(1, 0, profile(length(p) - u.start), 0);
  for (var i = 0; i < ${BLOBS}; i++) {
    let blob = u.blobs[i];
    if (distance(p, blob.xyz * u.start) < blob.w) { s.x = 0.5; s.y = 0.5; }
  }
  a[index(vec3i(id))] = pack(s);
  b[index(vec3i(id))] = pack(s);
  textureStore(texture, id, toTexel(s.z, s.y, 0.5));
}`;

// Lists the blocks that have some of the surface in them or right beside them. Also measures how
// far out the body reaches and the most B on its surface.
const listBlocksShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read> a: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> blocks: array<u32>;
@group(0) @binding(3) var<storage, read_write> counts: Counters;
@group(0) @binding(4) var volume: texture_3d<f32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let corner = 4 * vec3i(id);
  if (any(id >= vec3u(u32(M)))) { return; }
  // One texel of the volume's third level is the average of one block, so this quickly passes
  // over blocks that are deep inside the body or far outside it.
  var least = 1.0;
  var largest = 0.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let phi = toPhi(textureLoad(volume, clamp(vec3i(id) + vec3i(x, y, z), vec3i(0), vec3i(M - 1)), 2));
    least = min(least, phi);
    largest = max(largest, phi);
  } } }
  if (largest == 0.0 || least > 0.999) { return; }
  var inUse = false;
  var most = 0.0;
  var reach = 0.0;
  for (var z = -1; z < 5; z++) { for (var y = -1; y < 5; y++) { for (var x = -1; x < 5; x++) {
    let p = corner + vec3i(x, y, z);
    if (any(p < vec3i(0)) || any(p >= vec3i(N))) { continue; }
    let s = unpack(a[index(p)]);
    if (s.z >= 0.05 && s.z < 0.985) { inUse = true; }
    if (s.z > 0.3 && s.z < 0.9) { most = max(most, s.y); reach = max(reach, distance(vec3f(p), vec3f(f32(N) / 2.0))); }
  } } }
  if (!inUse) { return; }
  let slot = atomicAdd(&counts.blocks, 1u);
  atomicMax(&counts.rows, slot / 256u + 1u);
  blocks[slot] = id.x + M * (id.y + M * id.z);
  atomicMax(&counts.radius, u32(reach * 100.0));
  atomicMax(&counts.b, u32(most * 1000.0));
}`;

// The 18 neighbors that share a face or an edge. Faces weigh 1/3 and edges 1/6, so spots come out
// round. It's written out because a loop is slower.
const neighbors = [-1, 0, 1]
  .flatMap((z) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => [x, y, z])))
  .map((p) => [p, p.filter((d) => d).length])
  .filter(([, d]) => d === 1 || d === 2)
  .map(([p, d]) => `add(p + vec3i(${p}), 1.0 / ${d * 3}.0);`)
  .join('\n  ');

const stepShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read> a: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> b: array<vec2u>;
@group(0) @binding(3) var<storage, read> blocks: array<u32>;
@group(0) @binding(4) var<storage, read> counts: Counts;
@group(0) @binding(5) var volume: texture_3d<f32>;
var<private> total: f32;
var<private> around: vec2f;
var<private> phiAround: f32;
var<private> most: f32;
fn add(p: vec3i, c: f32) {
  let q = unpack(a[index(p)]);
  let w = c * (q.z * (1.0 - q.z) + 1e-5);
  total += w;
  around += w * q.xy;
  phiAround += c * q.z;
  most = max(most, q.z);
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let slot = group.x + 256u * group.y;
  if (slot >= counts.blocks) { return; }
  let p = blockAt(blocks[slot]) + vec3i(local);
  let s = unpack(a[index(p)]);
  if (s.z == 1.0 || any(p < vec3i(1)) || any(p >= vec3i(N - 1))) { b[index(p)] = pack(s); return; }
  ${neighbors}
  // Space that isn't touching the body stays empty.
  if (max(most, s.z) < 0.05) { b[index(p)] = pack(s); return; }
  let lap = 4.0 * (around / total - s.xy);
  let r = s.x * s.y * s.y;
  var o = s;
  o.x = clamp(s.x + ${DIFFUSION * DA} * lap.x - r + u.f * (1.0 - s.x), 0.0, 1.0);
  o.y = clamp(s.y + ${DIFFUSION * DB} * lap.y + r - (u.f + u.k) * s.y, 0.0, 1.0);
  // Growth slows to a stop as the body reaches the size of the grid.
  let room = 1.0 - smoothstep(0.75, 1.0, f32(counts.radius) / 100.0 / (f32(N) / 2.0 - 7.0));
  // Crowded hollows get less food than tips.
  let food = clamp(1.0 + u.crowding * (0.5 - textureLoad(volume, p, 0).w), 0.0, 6.0);
  // Where some of the body was cut away, it regrows whatever its size and however crowded it is.
  let cut = s.w > 0.5;
  let rate = select(u.grow * food * room, ${HEAL}, cut);
  let grow = rate * smoothstep(${GROW_ABOVE}, ${GROW_ABOVE + 0.1}, s.y);
  // The body only ever grows; it never shrinks back.
  // Smoothing slows down along with growth. Otherwise it slowly fills in a finished body's hollows
  // until it's a ball.
  let hold = select(room, 1.0, cut) * ${HOLD} * (phiAround - 4.0 * s.z - s.z * (1.0 - s.z) * (1.0 - 2.0 * s.z));
  // No cell can rise above its highest neighbor, so nothing can start growing apart from the body.
  o.z = min(max(s.z, most), s.z + max(0.0, hold + grow * s.z * (1.0 - s.z)));
  if (o.z > 0.985) { o.z = 1.0; }
  if (o.z >= 0.5) { o.w = 0.0; }
  b[index(p)] = pack(o);
}`;

// Copies the listed blocks to the texture for drawing, and to the other buffer, so that cells
// that stop being simulated are the same in both. Also works out how much of the neighborhood is
// body: about half on a flat stretch, less out on a tip, more down in a hollow.
const copyShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read> a: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> b: array<vec2u>;
@group(0) @binding(3) var<storage, read> blocks: array<u32>;
@group(0) @binding(4) var<storage, read> counts: Counts;
@group(0) @binding(5) var texture: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(6) var coarse: texture_3d<f32>;
@group(0) @binding(7) var smooth_: sampler;
fn blurry(p: vec3i, e: vec3f) -> f32 { return toPhi(textureSampleLevel(coarse, smooth_, (vec3f(p) + 0.5 + e) / f32(N), 0.0)); }
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let slot = group.x + 256u * group.y;
  if (slot >= counts.blocks) { return; }
  let p = blockAt(blocks[slot]) + vec3i(local);
  let c = a[index(p)];
  b[index(p)] = c;
  let s = unpack(c);
  // Averaging seven blurry samples keeps it round, so lobes don't line up with the grid.
  var crowd = blurry(p, vec3f(0));
  for (var i = 0; i < 3; i++) {
    var e = vec3f(0);
    e[i] = ${(CROWD_REACH * n).toFixed(2)};
    crowd += blurry(p, e) + blurry(p, -e);
  }
  textureStore(texture, p, toTexel(s.z, s.y, crowd / 7.0));
}`;

// Halves a level of that texture into the next, so distant or blurry looks at the body are cheap.
// The first level is most of the work, so while it's growing only the listed blocks are done.
const halveShader = (n, listed) => `${shared(n)}
@group(0) @binding(1) var fine: texture_3d<f32>;
@group(0) @binding(2) var coarse: texture_storage_3d<rgba8unorm, write>;
${
  listed
    ? `@group(0) @binding(3) var<storage, read> blocks: array<u32>;
@group(0) @binding(4) var<storage, read> counts: Counts;
@compute @workgroup_size(2, 2, 2) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let slot = group.x + 256u * group.y;
  if (slot >= counts.blocks) { return; }
  let p = blockAt(blocks[slot]) / 2 + vec3i(local);`
    : `@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3i(id);
  if (any(id >= textureDimensions(coarse))) { return; }`
}
  var s = vec4f(0);
  for (var i = 0; i < 8; i++) { s += textureLoad(fine, 2 * p + vec3i(i & 1, (i >> 1) & 1, i >> 2), 0) / 8.0; }
  textureStore(coarse, p, toTexel(toPhi(s), s.z, s.w));
}`;

const traceCode = `
fn at(p: vec3f, level: f32) -> vec2f {
  let t = textureSampleLevel(volume, smooth_, (p + 0.5) / f32(N), level);
  return vec2f(toPhi(t), t.z);
}
// What's drawn is the surface with B standing up from it a little.
fn solid(p: vec3f) -> f32 { let s = at(p, 0.0); return s.x + 0.25 * min(s.y, 0.45) * min(1.0, 4.0 * s.x); }
// Distance along the ray to the surface, or -1
fn trace(o: vec3f, d: vec3f, from_: f32, to: f32) -> f32 {
  var t = from_;
  var last = 0.0;
  for (var i = 0; i < 200 && t < to; i++) {
    let p = o + d * t;
    // big steps through empty space
    if (at(p, 4.0).x < 0.0002) { last = 9.0; t += last; continue; }
    if (at(p, 2.0).x < 0.0005) { last = 3.0; t += last; continue; }
    let s = solid(p);
    if (s > 0.5) {
      var lo = t - last;
      var hi = t;
      for (var j = 0; j < 7; j++) { let mid = (lo + hi) / 2.0; if (solid(o + d * mid) > 0.5) { hi = mid; } else { lo = mid; } }
      return hi;
    }
    // phi's shape gives the distance to the surface when it's close
    last = clamp(0.7 * log((1.0 - s) / max(s, 0.02)), 0.35, 2.5);
    t += last;
  }
  return -1.0;
}
// Where a ray enters and leaves the grid
fn span(o: vec3f, d: vec3f) -> vec2f {
  let near = (vec3f(1.0) - o) / d;
  let far = (vec3f(f32(N) - 2.0) - o) / d;
  let lo = min(near, far);
  let hi = max(near, far);
  return vec2f(max(max(lo.x, lo.y), max(lo.z, 0.0)), min(hi.x, min(hi.y, hi.z)));
}
`;

// Finds the spot on the body under the pointer, and leaves it on the GPU for the brush to use.
const pickShader = (n) => `${shared(n)}
@group(0) @binding(1) var volume: texture_3d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var<storage, read_write> hit: vec4f;${traceCode}
@compute @workgroup_size(1) fn main() {
  let d = normalize(u.forward.xyz * u.up.w + u.right.xyz * u.brush.x + u.up.xyz * u.brush.y);
  let ends = span(u.eye.xyz, d);
  let t = select(-1.0, trace(u.eye.xyz, d, ends.x, ends.y), ends.x < ends.y);
  hit = vec4f(u.eye.xyz + d * t, t);
}`;

// Paints B onto the surface, or carves a hole.
const brushShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read_write> a: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> b: array<vec2u>;
@group(0) @binding(3) var<storage, read> hit: vec4f;
@group(0) @binding(4) var texture: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3i(id) + vec3i(hit.xyz - u.brush.w - 6.0);
  if (hit.w < 0.0 || any(p < vec3i(0)) || any(p >= vec3i(N))) { return; }
  let d = distance(vec3f(p), hit.xyz) - u.brush.w;
  var s = unpack(a[index(p)]);
  if (u.brushMode > 0.5) {
    let left = profile(-d);
    if (s.z >= 0.5 && left < 0.5) { s.w = 1.0; } // remember this was cut, so it can heal
    s.z = min(s.z, left);
  }
  else if (d < 0.0) { s.x = 0.5; s.y = 0.5; }
  a[index(p)] = pack(s);
  b[index(p)] = pack(s);
  textureStore(texture, p, toTexel(s.z, s.y, 0.5));
}`;

const pictureCode = `
struct Picture {
  eye: vec4f, forward: vec4f, right: vec4f, up: vec4f, // up.w: how zoomed in the lens is
  lastEye: vec4f, lastForward: vec4f, lastRight: vec4f, lastUp: vec4f,
  size: vec2f, short: f32, shift: f32,
  jitter: vec2f, frame: f32, fade: f32,
  low: vec4f, mid: vec4f, high: vec4f,
  small: vec2f, // size that frames are drawn at, before they're blended into the full size
  keep: f32, // how much of the last picture to blend in
}
@group(0) @binding(0) var<uniform> v: Picture;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1) * 4.0 - 1.0, f32(i >> 1) * 4.0 - 1.0, 0, 1);
}
fn toUv(pixel: vec2f) -> vec2f { return (2.0 * pixel - v.size) / v.short * vec2f(1, -1) + vec2f(0, v.shift); }
fn direction(uv: vec2f) -> vec3f { return normalize(v.forward.xyz * v.up.w + v.right.xyz * uv.x + v.up.xyz * uv.y); }
`;

const drawShader = (
  n,
) => `${shared(n).replace('@group(0) @binding(0) var<uniform> u: Params;', '')}${pictureCode}
@group(0) @binding(1) var volume: texture_3d<f32>;
@group(0) @binding(2) var smooth_: sampler;${traceCode}
fn fromCamera(d: vec3f) -> vec3f { return normalize(d.x * v.right.xyz + d.y * v.up.xyz + d.z * v.forward.xyz); }
fn tint(b: f32) -> vec3f {
  let ridge = clamp(b / 0.36, 0.0, 1.0);
  return mix(mix(v.low.rgb, v.mid.rgb, smoothstep(0.05, 0.5, ridge)), v.high.rgb, smoothstep(0.4, 0.95, ridge)) * 0.8;
}
// How much light gets through a cone that widens as it goes
fn cone(o: vec3f, d: vec3f, width: f32, from_: f32, reach: f32) -> f32 {
  var open = 1.0;
  var t = from_;
  while (t < reach && open > 0.02) {
    let size = max(1.0, width * t);
    open *= 1.0 - clamp(at(o + d * t, log2(size)).x * 1.1, 0.0, 1.0) * 0.75;
    t += size * 0.75;
  }
  return max(0.0, open - 0.02) / 0.98; // so stopping early leaves no visible step
}
const KEY = vec3f(3.5, 2.95, 2.3);
// The room: a big soft light overhead, a dim cool glow all around, and a warm floor.
fn room(d: vec3f) -> vec3f {
  let up = dot(d, v.up.xyz);
  let sky = mix(vec3f(0.020, 0.013, 0.014), vec3f(0.060, 0.098, 0.165), smoothstep(-0.7, 0.8, up));
  let box = smoothstep(0.80, 0.97, dot(d, fromCamera(vec3f(-0.6, 0.72, -0.3))));
  return sky + box * vec3f(0.7, 0.62, 0.52);
}
// Light arriving through a wide cone: the room, where nothing's in the way, and what bounces off
// the rest of the body, in its color
fn gather(o: vec3f, d: vec3f, light: vec3f, width: f32, from_: f32) -> vec3f {
  var open = 1.0;
  var t = from_;
  var c = vec3f(0);
  while (t < 60.0 && open > 0.03) {
    let size = max(1.0, width * t);
    let p = o + d * t;
    let level = log2(size);
    let s = at(p, level);
    let block = clamp(s.x * 1.1, 0.0, 1.0) * 0.75;
    if (block > 0.004) {
      // whether the key light reaches that part of the body
      let lit = 1.0 - clamp(1.3 * at(p + light * (3.0 + 2.0 * size), level + 0.5).x, 0.0, 1.0);
      c += open * block * tint(s.y / max(s.x, 0.25)) * (lit * lit * 0.17 * KEY + vec3f(0.006, 0.009, 0.015));
    }
    open *= 1.0 - block;
    t += size * 0.8;
  }
  return c + open * room(d);
}
fn background(uv: vec2f) -> vec3f {
  let far = length((uv - vec2f(-0.1, 0.15)) * vec2f(0.8, 1.0));
  return mix(vec3f(0.026, 0.036, 0.048), vec3f(0.003, 0.004, 0.007), smoothstep(0.0, 1.7, far));
}
fn noise(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = toUv((pixel.xy + v.jitter) * v.size / v.small);
  let bg = background(uv);
  let o = v.eye.xyz;
  let d = direction(uv);
  let ends = span(o, d);
  if (ends.x >= ends.y) { return vec4f(bg, 0); }
  let t = trace(o, d, ends.x, ends.y);
  if (t < 0.0) { return vec4f(bg, 0); }
  let p = o + d * t;
  var g = vec3f(0);
  for (var i = 0; i < 4; i++) { // tetrahedral gradient, so the normal has no grain along the axes
    let e = vec3f(vec3i(((i + 3) >> 1) & 1, (i >> 1) & 1, i & 1) * 2 - 1);
    g += e * (solid(p + e * 0.7) + 0.6 * solid(p + e * 1.5)); // the wider one hides the grid
  }
  let normal = -normalize(g);
  // Every frame aims its cones a little differently, and blending frames smooths that out.
  let n1 = fract(noise(pixel.xy) + 0.61803399 * v.frame);
  let n2 = fract(noise(pixel.yx + vec2f(37.0, 17.0)) + 0.75487767 * v.frame);
  let color = tint(at(p, 0.0).y);
  let toEye = -d;

  // the key light, from the upper left, warm and big enough for soft edges
  let light = fromCamera(vec3f(-0.72, 0.62, -0.24));
  let side = normalize(cross(light, v.forward.xyz));
  let turn = 6.2831853 * n1;
  let aim = normalize(light + 0.09 * sqrt(n2) * (cos(turn) * side + sin(turn) * cross(light, side)));
  let sun = cone(p + normal * 1.2, aim, 0.07, 0.8 + 0.6 * n2, 130.0);
  let facing = dot(normal, light);
  let through = cone(p - normal, light, 0.4, 1.0, 16.0); // light coming through where it's thin
  var c = color * KEY * sun * (0.8 * max(facing, 0.0) + 0.2 * max(0.0, (facing + 0.3) / 1.3));
  c += color * sqrt(color) * KEY * through * vec3f(0.17, 0.07, 0.045);

  // a cool light from behind, to pick out the edges
  let back = fromCamera(vec3f(0.75, 0.35, 0.62));
  let behind = max(dot(normal, back), 0.0);
  if (behind > 0.0) { c += (color + 0.25 * pow(1.0 - max(dot(normal, toEye), 0.0), 3.0)) * behind * cone(p + normal * 1.5, back, 0.15, 1.0 + n1, 110.0) * vec3f(0.8, 1.25, 1.9); }

  // the room and the body's own bounced light, from three wide cones
  let a1 = normalize(cross(normal, select(vec3f(1, 0, 0), vec3f(0, 1, 0), abs(normal.x) > 0.7)));
  let a2 = cross(normal, a1);
  var soft = 0.28 * gather(p + normal * 1.2, normal, light, 1.0, 1.0);
  for (var i = 0; i < 2; i++) {
    let a = 3.1415927 * (f32(i) + n1);
    soft += 0.36 * gather(p + normal * 1.2, normalize(0.55 * normal + 0.835 * (cos(a) * a1 + sin(a) * a2)), light, 0.9, 0.8 + 0.6 * n2);
  }
  c += color * soft;

  // a glaze: reflections of the lights and the room
  let gloss = 0.04 + 0.96 * pow(1.0 - max(dot(normal, toEye), 0.0), 5.0);
  let halfway = normalize(light + toEye);
  c += sun * max(facing, 0.0) * KEY * 0.05 * 7.0 * pow(max(dot(normal, halfway), 0.0), 90.0);
  c += min(gloss, 0.5) * gather(p + normal * 1.5, reflect(d, normal), light, 0.25, 1.0 + n1);
  return vec4f(mix(bg, c, v.fade), t);
}`;

// Blends each frame with the ones before it, following the body as it turns, which smooths edges
// and the noise in the light. Then turns light into screen colors.
const blendShader = `${pictureCode}
@group(0) @binding(1) var now: texture_2d<f32>;
@group(0) @binding(2) var before: texture_2d<f32>;
@group(0) @binding(3) var smooth_: sampler;
struct Out { @location(0) keep: vec4f, @location(1) screen: vec4f }
// Bright spots count less, so that a highlight doesn't flicker.
fn squash(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn unsquash(c: vec3f) -> vec3f { return c / max(1e-3, 1.0 - max(c.r, max(c.g, c.b))); }
@fragment fn fragment(@builtin(position) pixel: vec4f) -> Out {
  // This frame is smaller than the picture. Its pixels were aimed at slightly different spots
  // each time, so the ones that land near this pixel count most, and fill in the detail.
  let here = pixel.xy * v.small / v.size;
  let q = vec2i(floor(here - v.jitter));
  let most = vec2i(v.small) - 1;
  var mean = vec3f(0);
  var square = vec3f(0);
  var t = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let s = textureLoad(now, clamp(q + vec2i(x, y), vec2i(0), most), 0);
    let c = squash(s.rgb);
    mean += c / 9.0;
    square += c * c / 9.0;
    if (s.a > 0.0 && (t == 0.0 || s.a < t)) { t = s.a; }
  } }
  var c = squash(textureSampleLevel(now, smooth_, (here - v.jitter) / v.small, 0.0).rgb);
  let miss = (here - v.jitter - vec2f(q) - 0.5) * v.size / v.small;
  let fresh = (1.0 - v.keep) * mix(0.15, 1.4, exp(-1.5 * dot(miss, miss)));
  // where this spot was in the last picture
  var was = pixel.xy;
  if (t > 0.0) {
    let r = v.eye.xyz + direction(toUv(pixel.xy)) * t - v.lastEye.xyz;
    let uv = vec2f(dot(r, v.lastRight.xyz), dot(r, v.lastUp.xyz)) * v.lastUp.w / dot(r, v.lastForward.xyz);
    was = ((uv - vec2f(0, v.shift)) * vec2f(1, -1) * v.short + v.size) / 2.0;
  }
  if (v.keep > 0.0 && all(was >= vec2f(0)) && all(was <= v.size)) {
    let spread = 2.0 * sqrt(max(vec3f(0), square - mean * mean)) + 0.004;
    let old = clamp(textureSampleLevel(before, smooth_, was / v.size, 0.0).rgb, mean - spread, mean + spread);
    c = mix(old, c, min(1.0, fresh));
  }
  let x = unsquash(c);
  let mapped = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0), vec3f(1));
  let grain = fract(52.9829189 * fract(dot(pixel.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return Out(vec4f(c, 1), vec4f(pow(mapped, vec3f(1.0 / 2.2)) + grain / 255.0, 1));
}`;

// Repeatable random numbers from a seed (mulberry32)
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Evenly scattered numbers from 0 to 1 (Halton), for where in a pixel each frame looks
const halton = (i, base) => {
  let [f, r] = [1, 0];
  for (; i > 0; i = Math.floor(i / base)) r += (f /= base) * (i % base);
  return r;
};

// Returns null if this browser can't do it. size has to be a multiple of 32.
export const createBody = async (canvas, {size, onLost}) => {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: 'high-performance',
  });
  if (!adapter) return null;
  const n = size;
  const bytes = n ** 3 * 8;
  const {maxStorageBufferBindingSize, maxBufferSize} = adapter.limits;
  if (Math.min(maxStorageBufferBindingSize, maxBufferSize) < bytes) return null;
  const device = await adapter.requestDevice({
    requiredLimits: {
      maxStorageBufferBindingSize: Math.max(bytes, 134217728),
      maxBufferSize: Math.max(bytes, 268435456),
    },
  });
  device.lost.then((e) => e.reason !== 'destroyed' && onLost(e.message));
  device.addEventListener('uncapturederror', (e) =>
    console.error(e.error.message),
  );
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');

  const {STORAGE, UNIFORM, COPY_DST, COPY_SRC, INDIRECT, MAP_READ} =
    GPUBufferUsage;
  const buffer = (size, usage) => device.createBuffer({size, usage});
  const a = buffer(bytes, STORAGE);
  const b = buffer(bytes, STORAGE);
  const blocks = buffer((n / 4) ** 3 * 4, STORAGE);
  const counts = buffer(16, STORAGE | COPY_DST | COPY_SRC);
  const readback = buffer(16, COPY_DST | MAP_READ);
  const groupsOf = buffer(12, INDIRECT | COPY_DST); // how many groups to dispatch for the blocks
  device.queue.writeBuffer(groupsOf, 0, new Uint32Array([256, 0, 1]));
  const hit = buffer(16, STORAGE);
  const uniforms = buffer(FLOATS * 4, UNIFORM | COPY_DST);
  const picture = buffer(56 * 4, UNIFORM | COPY_DST);
  const levels = 6;
  const {STORAGE_BINDING, TEXTURE_BINDING, RENDER_ATTACHMENT} = GPUTextureUsage;
  const texture = device.createTexture({
    size: [n, n, n],
    dimension: '3d',
    format: 'rgba8unorm',
    mipLevelCount: levels,
    usage: STORAGE_BINDING | TEXTURE_BINDING,
  });
  const volume = texture.createView();
  const level = (i) =>
    texture.createView({baseMipLevel: i, mipLevelCount: 1, dimension: '3d'});

  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({device, format, alphaMode: 'opaque'});

  const compute = (code) =>
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: {module: device.createShaderModule({code})},
    });
  const render = (code, ...formats) => {
    const module = device.createShaderModule({code});
    return device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {module},
      fragment: {module, targets: formats.map((format) => ({format}))},
    });
  };
  const HDR = 'rgba16float';
  const [
    start,
    listBlocks,
    step,
    copy,
    halveListed,
    halve,
    pick,
    brush,
    draw,
    blend,
  ] = await Promise.all([
    compute(startShader(n)),
    compute(listBlocksShader(n)),
    compute(stepShader(n)),
    compute(copyShader(n)),
    compute(halveShader(n, true)),
    compute(halveShader(n, false)),
    compute(pickShader(n)),
    compute(brushShader(n)),
    render(drawShader(n), HDR),
    render(blendShader, HDR, format),
  ]);
  // null skips a binding the shader doesn't use
  const bind = (pipeline, ...resources) =>
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: resources.flatMap((r, binding) =>
        r
          ? [{binding, resource: r instanceof GPUBuffer ? {buffer: r} : r}]
          : [],
      ),
    });
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  });
  const groups = {
    start: bind(start, uniforms, a, b, level(0)),
    listBlocks: bind(listBlocks, null, a, blocks, counts, volume),
    step: [
      bind(step, uniforms, a, b, blocks, counts, volume),
      bind(step, uniforms, b, a, blocks, counts, volume),
    ],
    copy: bind(copy, null, a, b, blocks, counts, level(0), level(3), sampler),
    halveListed: bind(halveListed, null, level(0), level(1), blocks, counts),
    halve: [...Array(levels - 1)].map((_, i) =>
      bind(halve, null, level(i), level(i + 1)),
    ),
    pick: bind(pick, uniforms, volume, sampler, hit),
    brush: bind(brush, uniforms, a, b, hit, level(0)),
    draw: bind(draw, picture, volume, sampler),
  };
  const problem =
    (await device.popErrorScope()) ?? (await device.popErrorScope());
  if (problem) {
    device.destroy();
    throw new Error(problem.message);
  }

  let clock = 0;
  let changed = true; // whether something other than a step changed the body
  const stats = {radius: START_RADIUS, b: 0.5, blocks: 0, clock: 0, ms: 8};
  let reading = false;
  const values = new Float32Array(FLOATS);

  const run = (pass, pipeline, group, ...size) => {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    if (size.length) pass.dispatchWorkgroups(...size);
    else pass.dispatchWorkgroupsIndirect(groupsOf, 0); // the listed blocks
  };
  const within = (encoder, work) => {
    const pass = encoder.beginComputePass();
    work(pass);
    pass.end();
  };
  const remakeList = (encoder) => {
    encoder.clearBuffer(counts);
    const across = n / 16;
    within(encoder, (pass) =>
      run(pass, listBlocks, groups.listBlocks, across, across, across),
    );
    encoder.copyBufferToBuffer(counts, 4, groupsOf, 4, 4);
  };
  const halveFrom = (pass, first) => {
    for (let i = first; i < levels - 1; i++) {
      const across = Math.ceil(n / 2 ** (i + 1) / 4);
      run(pass, halve, groups.halve[i], across, across, across);
    }
  };

  const setView = (view) => {
    values.set([...view.eye, 0, ...view.forward, 0], 4);
    values.set([...view.right, 0, ...view.up, view.zoom], 12);
  };

  // The picture so far, and the frame being added to it
  let frames = [];
  let sized = '';
  let shown = 0; // frames drawn since the picture was last thrown away
  let last; // the view it was drawn from
  const fitPicture = () => {
    const {width, height} = canvas;
    if (sized === `${width}x${height}`) return;
    sized = `${width}x${height}`;
    for (const f of frames) f.destroy();
    const small = [width, height].map((d) => Math.ceil(d * DRAWN));
    frames = [small, [width, height], [width, height]].map((size) =>
      device.createTexture({
        size,
        format: HDR,
        usage: RENDER_ATTACHMENT | TEXTURE_BINDING,
      }),
    );
    frames.small = small;
    const [now, ...past] = (frames.views = frames.map((f) => f.createView()));
    groups.blend = past.map((view) => bind(blend, picture, now, view, sampler));
    shown = 0;
  };
  const drawTo = (encoder, pipeline, group, ...views) => {
    const pass = encoder.beginRenderPass({
      colorAttachments: views.map((view) => ({
        view,
        loadOp: 'clear',
        storeOp: 'store',
      })),
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  };

  return {
    n,
    // radius and b are measured on the GPU. ms is how long it takes over a frame, smoothed.
    stats,
    device,
    // Starts over from a small ball with a few dabs of B on it.
    restart(seed, blobs = 9) {
      const next = random(seed);
      for (let i = 0; i < BLOBS; i++) {
        const z = 2 * next() - 1;
        const angle = 2 * Math.PI * next();
        const r = Math.sqrt(1 - z * z);
        const size = i < blobs ? 3.2 + 1.6 * next() : 0;
        values.set(
          [r * Math.cos(angle), z, r * Math.sin(angle), size],
          28 + i * 4,
        );
      }
      values[25] = START_RADIUS;
      clock = 0;
      device.queue.writeBuffer(uniforms, 0, values);
      const encoder = device.createCommandEncoder();
      within(encoder, (pass) =>
        run(pass, start, groups.start, n / 4, n / 4, n / 4),
      );
      device.queue.submit([encoder.finish()]);
      changed = true;
      shown = 0;
      Object.assign(stats, {radius: START_RADIUS, b: 0.5, clock: 0});
    },
    // Paints B on the spot under the pointer, or carves a hole there. x and y are in the same
    // units as the picture: 1 is half the canvas's shorter side.
    brush([x, y], view, radius, carve) {
      setView(view);
      values.set([x, y, 0, radius, carve ? 1 : 0], 20);
      device.queue.writeBuffer(uniforms, 0, values);
      const encoder = device.createCommandEncoder();
      const across = Math.ceil((2 * radius + 12) / 4);
      within(encoder, (pass) => {
        run(pass, pick, groups.pick, 1);
        run(pass, brush, groups.brush, across, across, across);
      });
      device.queue.submit([encoder.finish()]);
      changed = true;
    },
    // Runs some steps and draws. view: {eye, forward, right, up, zoom}, in
    // cells. palette: three colors, each [r, g, b], from no B to the most.
    frame({steps, chemistry, view, palette, fade = 1, shift = 0}) {
      const {feed, kill, growth, crowding} = chemistry;
      values.set([feed, kill, growth, crowding]);
      device.queue.writeBuffer(uniforms, 0, values);
      const encoder = device.createCommandEncoder();
      if (changed) {
        within(encoder, (pass) => halveFrom(pass, 0));
        remakeList(encoder);
        within(encoder, (pass) => run(pass, copy, groups.copy));
        changed = false;
      }
      for (let left = steps; left > 0; ) {
        const now = Math.min(left, BATCH - (clock % BATCH));
        within(encoder, (pass) => {
          for (let i = 0; i < now; i++)
            run(pass, step, groups.step[(clock + i) % 2]);
        });
        clock += now;
        left -= now;
        if (clock % BATCH) break;
        within(encoder, (pass) => {
          run(pass, copy, groups.copy);
          run(pass, halveListed, groups.halveListed);
          halveFrom(pass, 1);
        });
        remakeList(encoder);
      }

      fitPicture();
      const {width, height} = canvas;
      const camera = [
        ...[...view.eye, 0, ...view.forward, 0],
        ...[...view.right, 0, ...view.up, view.zoom],
      ];
      const i = shown % 32;
      device.queue.writeBuffer(
        picture,
        0,
        new Float32Array([
          ...camera,
          ...(last ?? camera),
          ...[width, height, Math.min(width, height), shift],
          ...[
            halton(i + 1, 2) - 0.5,
            halton(i + 1, 3) - 0.5,
            shown % 1000,
            fade,
          ],
          ...palette.flatMap((color) => [...color.map((c) => c ** 2.2), 0]),
          ...frames.small,
          Math.min(0.94, shown / (shown + 1)),
        ]),
      );
      last = camera;
      const [now, ...past] = frames.views;
      drawTo(encoder, draw, groups.draw, now);
      drawTo(
        encoder,
        blend,
        groups.blend[shown % 2],
        past[1 - (shown % 2)],
        context.getCurrentTexture().createView(),
      );
      shown++;

      const read = !reading;
      if (read) encoder.copyBufferToBuffer(counts, 0, readback, 0, 16);
      device.queue.submit([encoder.finish()]);
      stats.clock = clock;
      const sent = performance.now();
      device.queue.onSubmittedWorkDone().then(
        () => (stats.ms += (performance.now() - sent - stats.ms) * 0.15),
        () => {},
      );
      if (read) {
        reading = true;
        const from = clock;
        readback.mapAsync(GPUMapMode.READ).then(
          () => {
            const [blocks, , radius, b] = new Uint32Array(
              readback.getMappedRange(),
            );
            readback.unmap();
            reading = false;
            // a restart may have happened while this was on its way
            if (from <= clock)
              Object.assign(stats, {
                blocks,
                radius: radius / 100,
                b: b / 1000,
              });
          },
          () => {},
        );
      }
    },
  };
};
