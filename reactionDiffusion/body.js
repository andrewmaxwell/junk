import {DA, DB} from './chemistry.js';

// Gray-Scott on the surface of a solid body that grows wherever there's B, on WebGPU.
//
// The body is a phase field on an N³ grid: phi is 1 inside, 0 outside, and falls from one to the
// other over a few cells. The chemistry only matters in that thin shell: each neighbor counts in
// proportion to phi (1 - phi), which is largest right at the surface, so A and B spread along it
// and not through it. Where there's enough B, the surface moves outward. That's the whole rule.
// Growth stretches the surface, which makes room for the pattern to keep dividing.

// Patterns are drawn finer than in the flat view by slowing both diffusions by the same factor,
// so more of them fit around the body.
const DIFFUSION = 0.55;
// Width of the surface, in cells, and how fast it's held to that shape. The second one also
// smooths away sharp edges.
const WIDTH = 1;
const HOLD = 0.01;
// The surface grows where B is above this.
const GROW_ABOVE = 0.15;
// How fast wounds grow back.
const HEAL = 0.012;
// Steps are run this many at a time. Between batches the list of blocks the surface passes
// through and the texture are updated. The surface can't cross a cell in that time.
export const BATCH = 8;
// How far away, in cells, other parts of the body crowd a spot.
const CROWD_REACH = 9;
const BLOBS = 16;
const FLOATS = 40 + BLOBS * 4;

const shared = (n) => `
const N = ${n};
const M = ${n / 4}; // blocks of 4x4x4 cells along each side
struct Params {
  f: f32, k: f32, grow: f32, unused: f32,
  eye: vec4f, forward: vec4f, right: vec4f, up: vec4f, // up.w: how zoomed in the lens is
  brush: vec4f, // where on the screen (xy) and radius (w)
  brushMode: f32, start: f32, crowding: f32, fade: f32,
  low: vec4f, mid: vec4f, high: vec4f,
  blobs: array<vec4f, ${BLOBS}>,
}
@group(0) @binding(0) var<uniform> u: Params;
fn index(p: vec3i) -> i32 { return p.x + N * (p.y + N * p.z); }
fn unpackBlock(b: u32) -> vec3i { return 4 * vec3i(i32(b) % M, (i32(b) / M) % M, i32(b) / (M * M)); }
// phi across a surface that's d cells away, cut off so that space far from the body is exactly 0
fn profile(d: f32) -> f32 {
  let phi = 1.0 / (1.0 + exp(d / ${WIDTH.toFixed(1)}));
  return select(select(phi, 0.0, phi < 0.02), 1.0, phi > 0.995);
}
struct Info { count: atomic<u32>, radius: atomic<u32>, b: atomic<u32> }
`;

// x and y are A and B, z is phi, and w is 1 where this cell was cut out of the body.
const startShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read_write> a: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> b: array<vec4f>;
@compute @workgroup_size(8, 8, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id) - f32(N) / 2.0;
  var s = vec4f(1, 0, profile(length(p) - u.start), 0);
  for (var i = 0; i < ${BLOBS}; i++) {
    let blob = u.blobs[i];
    if (distance(p, blob.xyz * u.start) < blob.w) { s.x = 0.5; s.y = 0.5; }
  }
  a[index(vec3i(id))] = s;
  b[index(vec3i(id))] = s;
}`;

// Lists the blocks that have some of the surface in them or right beside them. Only those are
// simulated. Also measures how far out the body reaches and the most B on its surface.
const listShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read> a: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> list: array<u32>;
@group(0) @binding(3) var<storage, read_write> info: Info;
@group(0) @binding(4) var volume: texture_3d<f32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let corner = 4 * vec3i(id);
  if (any(id >= vec3u(u32(M)))) { return; }
  // One texel of the volume's third level is the average of one block, so this quickly passes
  // over blocks that are deep inside the body or far outside it.
  var least = 1.0;
  var largest = 0.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let phi = textureLoad(volume, clamp(vec3i(id) + vec3i(x, y, z), vec3i(0), vec3i(M - 1)), 2).x;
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
    let s = a[index(p)];
    if (s.z > 0.0 && s.z < 0.99) { inUse = true; }
    if (s.z > 0.3 && s.z < 0.9) { most = max(most, s.y); reach = max(reach, distance(vec3f(p), vec3f(f32(N) / 2.0))); }
  } } }
  if (!inUse) { return; }
  let slot = atomicAdd(&info.count, 1u);
  if (slot >= 65535u) { atomicSub(&info.count, 1u); return; } // the most one dispatch can do
  list[slot] = id.x + M * (id.y + M * id.z);
  atomicMax(&info.radius, u32(reach * 100.0));
  atomicMax(&info.b, u32(most * 1000.0));
}`;

const stepShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read> a: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> b: array<vec4f>;
@group(0) @binding(3) var<storage, read> list: array<u32>;
@group(0) @binding(4) var<storage, read_write> info: Info;
@group(0) @binding(5) var volume: texture_3d<f32>;
@group(0) @binding(6) var smooth_: sampler;
fn blurry(p: vec3i, e: vec3f) -> f32 { return textureSampleLevel(volume, smooth_, (vec3f(p) + 0.5 + e) / f32(N), 3.0).x; }
fn weight(phi: f32) -> f32 { return phi * (1.0 - phi) + 1e-5; }
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let p = unpackBlock(list[group.x]) + vec3i(local);
  let s = a[index(p)];
  if (any(p < vec3i(1)) || any(p >= vec3i(N - 1)) || s.z >= 0.9999) { b[index(p)] = s; return; }
  // 19-point Laplacians: faces weigh 1/3 and edges 1/6, so spots come out round
  var total = 0.0;
  var around = vec2f(0);
  var lapPhi = 0.0;
  var most = 0.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let d = abs(x) + abs(y) + abs(z);
    if (d == 0 || d == 3) { continue; }
    let q = a[index(p + vec3i(x, y, z))];
    let c = select(1.0 / 6.0, 1.0 / 3.0, d == 1);
    let w = c * weight(q.z);
    total += w;
    around += w * q.xy;
    lapPhi += c * (q.z - s.z);
    most = max(most, q.z);
  } } }
  // Space that isn't touching the body stays empty.
  if (max(most, s.z) < 0.05) { b[index(p)] = s; return; }
  let lap = 4.0 * (around / total - s.xy);
  let r = s.x * s.y * s.y;
  var o = s;
  o.x = clamp(s.x + ${DIFFUSION * DA} * lap.x - r + u.f * (1.0 - s.x), 0.0, 1.0);
  o.y = clamp(s.y + ${DIFFUSION * DB} * lap.y + r - (u.f + u.k) * s.y, 0.0, 1.0);
  // Growth slows to a stop as the body reaches the size of the grid.
  let room = 1.0 - smoothstep(0.75, 1.0, f32(atomicLoad(&info.radius)) / 100.0 / (f32(N) / 2.0 - 7.0));
  // How much of the neighborhood is body: about half on a flat stretch, less out on a tip, more
  // down in a hollow, where less food would reach.
  // Averaging seven blurry samples keeps it round, so lobes don't line up with the grid.
  var crowd = blurry(p, vec3f(0));
  for (var i = 0; i < 3; i++) {
    var e = vec3f(0);
    e[i] = ${CROWD_REACH}.0;
    crowd += blurry(p, e) + blurry(p, -e);
  }
  crowd /= 7.0;
  let food = clamp(1.0 + u.crowding * (0.5 - crowd), 0.0, 6.0);
  // Where some of the body was cut away, it regrows whatever its size and however crowded it is.
  let cut = s.w > 0.5;
  let rate = select(u.grow * food * room, ${HEAL}, cut);
  let grow = rate * smoothstep(${GROW_ABOVE}, ${GROW_ABOVE + 0.1}, s.y);
  // The body only ever grows; it never shrinks back.
  // Smoothing slows down along with growth. Otherwise it slowly fills in a finished body's hollows
  // until it's a ball.
  let hold = select(room, 1.0, cut) * ${HOLD} * (lapPhi - s.z * (1.0 - s.z) * (1.0 - 2.0 * s.z) / ${WIDTH * WIDTH}.0);
  // No cell can rise above its highest neighbor, so nothing can start growing apart from the body.
  o.z = min(max(s.z, most), s.z + max(0.0, hold + grow * s.z * (1.0 - s.z)));
  if (o.z >= 0.5) { o.w = 0.0; }
  b[index(p)] = o;
}`;

// Paints B onto the surface, or carves a hole.
const brushShader = (n) => `${shared(n)}
@group(0) @binding(1) var<storage, read_write> a: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> b: array<vec4f>;
@group(0) @binding(3) var<storage, read> hit: vec4f;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3i(id) + vec3i(hit.xyz - u.brush.w - 6.0);
  if (hit.w < 0.0 || any(p < vec3i(0)) || any(p >= vec3i(N))) { return; }
  let d = distance(vec3f(p), hit.xyz) - u.brush.w;
  var s = a[index(p)];
  if (u.brushMode > 0.5) {
    let left = profile(-d);
    if (s.z >= 0.5 && left < 0.5) { s.w = 1.0; } // remember this was cut, so it can heal
    s.z = min(s.z, left);
  }
  else if (d < 0.0) { s.x = 0.5; s.y = 0.5; }
  a[index(p)] = s;
  b[index(p)] = s;
}`;

// Copies phi and B into a texture for drawing: all of it, or just the listed blocks.
const copyShader = (n, all) => `${shared(n)}
@group(0) @binding(1) var<storage, read> a: array<vec4f>;
@group(0) @binding(2) var t: texture_storage_3d<rgba16float, write>;
@group(0) @binding(3) var<storage, read> list: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let p = ${all ? '4 * vec3i(group)' : 'unpackBlock(list[group.x])'} + vec3i(local);
  let s = a[index(p)];
  textureStore(t, p, vec4f(s.z, s.y, 0, 1));
}`;

const traceCode = `
@group(0) @binding(1) var volume: texture_3d<f32>;
@group(0) @binding(2) var smooth_: sampler;
fn at(p: vec3f, level: f32) -> vec4f { return textureSampleLevel(volume, smooth_, (p + 0.5) / f32(N), level); }
fn phi(p: vec3f) -> f32 { return at(p, 0.0).x; }
// Distance along the ray to the surface, or -1
fn trace(o: vec3f, d: vec3f, from_: f32, to: f32) -> f32 {
  var t = from_;
  var last = 0.0;
  for (var i = 0; i < 260 && t < to; i++) {
    let p = o + d * t;
    if (at(p, 3.0).x < 0.0005) { last = 6.0; t += last; continue; }
    if (phi(p) > 0.5) {
      var lo = t - min(last, 6.0);
      var hi = t;
      for (var j = 0; j < 7; j++) { let mid = (lo + hi) / 2.0; if (phi(o + d * mid) > 0.5) { hi = mid; } else { lo = mid; } }
      return hi;
    }
    last = 0.8;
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
fn direction(uv: vec2f) -> vec3f { return normalize(u.forward.xyz * u.up.w + u.right.xyz * uv.x + u.up.xyz * uv.y); }
`;

// Finds the spot on the body under the pointer, and leaves it on the GPU for the brush to use.
const pickShader = (n) => `${shared(n)}${traceCode}
@group(0) @binding(3) var<storage, read_write> hit: vec4f;
@compute @workgroup_size(1) fn main() {
  let d = direction(u.brush.xy);
  let ends = span(u.eye.xyz, d);
  let t = select(-1.0, trace(u.eye.xyz, d, ends.x, ends.y), ends.x < ends.y);
  hit = vec4f(u.eye.xyz + d * t, t);
}`;

// Halves a level of that texture into the next. The blurry levels are what make the soft
// shadows cheap, and let rays skip empty space.
const halveShader = `
@group(0) @binding(0) var fine: texture_3d<f32>;
@group(0) @binding(1) var coarse: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= textureDimensions(coarse))) { return; }
  var s = vec4f(0);
  for (var i = 0; i < 8; i++) { s += textureLoad(fine, 2 * vec3i(id) + vec3i(i & 1, (i >> 1) & 1, i >> 2), 0); }
  textureStore(coarse, id, s / 8.0);
}`;

// The same for the first level, but only in the listed blocks, since it's most of the work.
const halveListedShader = (n) => `${shared(n)}
@group(0) @binding(1) var fine: texture_3d<f32>;
@group(0) @binding(2) var coarse: texture_storage_3d<rgba16float, write>;
@group(0) @binding(3) var<storage, read> list: array<u32>;
@compute @workgroup_size(2, 2, 2) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let p = unpackBlock(list[group.x]) + 2 * vec3i(local);
  var s = vec4f(0);
  for (var i = 0; i < 8; i++) { s += textureLoad(fine, p + vec3i(i & 1, (i >> 1) & 1, i >> 2), 0); }
  textureStore(coarse, p / 2, s / 8.0);
}`;

const drawShader = (n) => `${shared(n)}${traceCode}
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1) * 4.0 - 1.0, f32(i >> 1) * 4.0 - 1.0, 0, 1);
}
// How much light gets through a cone that widens as it goes
fn cone(o: vec3f, d: vec3f, width: f32, reach: f32) -> f32 {
  var open = 1.0;
  var t = 2.0;
  while (t < reach && open > 0.02) {
    let size = max(1.0, width * t);
    open *= 1.0 - clamp(at(o + d * t, log2(size)).x * 1.1, 0.0, 1.0) * 0.75;
    t += size * 0.75;
  }
  return max(0.0, open - 0.02) / 0.98; // so stopping early leaves no visible step
}
fn background(uv: vec2f) -> vec3f {
  return mix(vec3f(0.030, 0.048, 0.066), vec3f(0.006, 0.009, 0.014), smoothstep(0.0, 1.5, length(uv - vec2f(0, 0.1))));
}
fn finish(c: vec3f, at_: vec2f) -> vec4f {
  let x = max(c, vec3f(0));
  let mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  let grain = fract(52.9829189 * fract(dot(at_, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(pow(mapped, vec3f(1.0 / 2.2)) + grain / 255.0, 1);
}
@group(0) @binding(3) var<uniform> screen: vec4f;
@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = (2.0 * pixel.xy - screen.xy) / screen.z * vec2f(1, -1) + vec2f(0, screen.w);
  let bg = background(uv);
  let o = u.eye.xyz;
  let d = direction(uv);
  let ends = span(o, d);
  if (ends.x >= ends.y) { return finish(bg, pixel.xy); }
  let t = trace(o, d, ends.x, ends.y);
  if (t < 0.0) { return finish(bg, pixel.xy); }
  let p = o + d * t;
  var g = vec3f(0);
  for (var i = 0; i < 4; i++) { // tetrahedral gradient, so the normal has no grain along the axes
    let e = vec3f(vec3i(((i + 3) >> 1) & 1, (i >> 1) & 1, i & 1) * 2 - 1);
    g += e * (phi(p + e * 0.8) + 0.8 * phi(p + e * 1.9)); // the wider one hides the grid
  }
  let normal = -normalize(g);
  let light = normalize(-0.55 * u.right.xyz + 0.75 * u.up.xyz - 0.45 * u.forward.xyz);
  let s = at(p, 0.0);
  let ridge = clamp(s.y / 0.36, 0.0, 1.0);
  let sun = cone(p + normal * 2.0, light, 0.18, 90.0);
  let sky = 0.5 * cone(p + normal * 1.5, normal, 1.0, 50.0) + 0.5 * cone(p + normal * 1.5, normalize(normal + u.up.xyz), 0.9, 50.0);
  // light that soaks in and comes back out where the body is thin
  let through = cone(p - normal * 1.0, light, 0.4, 14.0);
  var color = mix(mix(u.low.rgb, u.mid.rgb, smoothstep(0.05, 0.5, ridge)), u.high.rgb, smoothstep(0.4, 0.95, ridge));
  let facing = dot(normal, light);
  let wrapped = max(0.0, (facing + 0.25) / 1.25);
  var c = color * (max(facing, 0.0) * 0.75 + wrapped * 0.25) * mix(0.0, 1.0, sun) * vec3f(2.3, 2.1, 1.85);
  c += color * sky * sky * vec3f(0.34, 0.44, 0.6);
  c += color * color * (0.12 + 0.6 * through) * vec3f(0.5, 0.3, 0.22);
  let halfway = normalize(light - d);
  let fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(halfway, -d), 0.0), 5.0);
  c += sun * max(facing, 0.0) * fresnel * 5.0 * pow(max(dot(normal, halfway), 0.0), 60.0);
  c += sky * pow(1.0 - max(dot(normal, -d), 0.0), 4.0) * vec3f(0.10, 0.16, 0.22);
  return finish(mix(bg, c, u.fade), pixel.xy);
}`;

// Repeatable random numbers from a seed (mulberry32)
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Returns null if this browser can't do it.
export const createBody = async (canvas, {size, onLost}) => {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: 'high-performance',
  });
  if (!adapter) return null;
  const n = size;
  const bytes = n ** 3 * 16;
  if (
    adapter.limits.maxStorageBufferBindingSize < bytes ||
    adapter.limits.maxBufferSize < bytes
  )
    return null;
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
  const cells = [buffer(bytes, STORAGE), buffer(bytes, STORAGE)];
  const list = buffer((n / 4) ** 3 * 4, STORAGE);
  const info = buffer(12, STORAGE | COPY_DST | COPY_SRC);
  const readback = buffer(12, COPY_DST | MAP_READ);
  const listed = buffer(12, INDIRECT | COPY_DST); // how many blocks to dispatch
  device.queue.writeBuffer(listed, 0, new Uint32Array([0, 1, 1]));
  const hit = buffer(16, STORAGE);
  const uniforms = buffer(FLOATS * 4, UNIFORM | COPY_DST);
  const screen = buffer(16, UNIFORM | COPY_DST);
  const levels = 5;
  const volume = device.createTexture({
    size: [n, n, n],
    dimension: '3d',
    format: 'rgba16float',
    mipLevelCount: levels,
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const level = (i) =>
    volume.createView({baseMipLevel: i, mipLevelCount: 1, dimension: '3d'});

  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({device, format, alphaMode: 'opaque'});

  const compute = (code) =>
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: {module: device.createShaderModule({code})},
    });
  const drawModule = device.createShaderModule({code: drawShader(n)});
  const [
    start,
    makeList,
    step,
    pick,
    brush,
    copyAll,
    copyListed,
    halve,
    halveListed,
    draw,
  ] = await Promise.all([
    compute(startShader(n)),
    compute(listShader(n)),
    compute(stepShader(n)),
    compute(pickShader(n)),
    compute(brushShader(n)),
    compute(copyShader(n, true)),
    compute(copyShader(n, false)),
    compute(halveShader),
    compute(halveListedShader(n)),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {module: drawModule},
      fragment: {module: drawModule, targets: [{format}]},
    }),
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
  const both = [0, 1];
  const groups = {
    start: bind(start, uniforms, ...cells),
    list: both.map((i) =>
      bind(makeList, null, cells[i], list, info, volume.createView()),
    ),
    step: both.map((i) =>
      bind(
        step,
        uniforms,
        cells[i],
        cells[1 - i],
        list,
        info,
        volume.createView(),
        sampler,
      ),
    ),
    pick: bind(pick, uniforms, volume.createView(), sampler, hit),
    brush: bind(brush, uniforms, ...cells, hit),
    copyAll: both.map((i) => bind(copyAll, null, cells[i], level(0))),
    copyListed: both.map((i) =>
      bind(copyListed, null, cells[i], level(0), list),
    ),
    halveListed: bind(halveListed, null, level(0), level(1), list),
    halve: [...Array(levels - 1)].map((_, i) =>
      bind(halve, level(i), level(i + 1)),
    ),
    draw: bind(draw, uniforms, volume.createView(), sampler, screen),
  };
  const problem =
    (await device.popErrorScope()) ?? (await device.popErrorScope());
  if (problem) {
    device.destroy();
    throw new Error(problem.message);
  }

  let current = 0; // which of cells is the latest
  let clock = 0;
  let stale = true; // whether the list and the whole texture need remaking
  const startRadius = n * 0.09;
  const stats = {radius: startRadius, b: 0.5, blocks: 0, clock: 0};
  let reading = false;
  const values = new Float32Array(FLOATS);

  const run = (encoder, pipeline, group, ...size) => {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(...size);
    pass.end();
  };
  const remakeList = (encoder) => {
    encoder.clearBuffer(info);
    const across = Math.ceil(n / 16);
    run(encoder, makeList, groups.list[current], across, across, across);
    encoder.copyBufferToBuffer(info, 0, listed, 0, 4);
  };

  const copy = (encoder, all) => {
    const pass = encoder.beginComputePass();
    pass.setPipeline(all ? copyAll : copyListed);
    pass.setBindGroup(0, (all ? groups.copyAll : groups.copyListed)[current]);
    if (all) pass.dispatchWorkgroups(n / 4, n / 4, n / 4);
    else pass.dispatchWorkgroupsIndirect(listed, 0);
    if (!all) {
      pass.setPipeline(halveListed);
      pass.setBindGroup(0, groups.halveListed);
      pass.dispatchWorkgroupsIndirect(listed, 0);
    }
    pass.setPipeline(halve);
    groups.halve.forEach((group, i) => {
      if (i === 0 && !all) return;
      const across = Math.ceil(n / 2 ** (i + 1) / 4);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(across, across, across);
    });
    pass.end();
  };

  const setView = (view) => {
    values.set([...view.eye, 0, ...view.forward, 0], 4);
    values.set([...view.right, 0, ...view.up, view.zoom], 12);
  };
  const setChemistry = ({feed, kill, growth, crowding}) => {
    values[0] = feed;
    values[1] = kill;
    values[2] = growth;
    values[26] = crowding;
  };

  return {
    n,
    stats,
    device,
    // Starts over from a small ball with a few dabs of B on it.
    restart(seed, blobs = 9) {
      const next = random(seed);
      for (let i = 0; i < BLOBS; i++) {
        const z = 2 * next() - 1;
        const a = 2 * Math.PI * next();
        const r = Math.sqrt(1 - z * z);
        const size = i < blobs ? 3.2 + 1.6 * next() : 0;
        values.set([r * Math.cos(a), z, r * Math.sin(a), size], 40 + i * 4);
      }
      values[25] = startRadius;
      clock = 0;
      device.queue.writeBuffer(uniforms, 0, values);
      const encoder = device.createCommandEncoder();
      run(encoder, start, groups.start, n / 8, n / 8, n / 4);
      device.queue.submit([encoder.finish()]);
      stale = true;
      Object.assign(stats, {radius: startRadius, b: 0.5, clock: 0});
    },
    // Paints B on the spot under the pointer, or carves a hole there. x and y are in the same
    // units as the picture: 1 is half the canvas's shorter side.
    brush([x, y], view, radius, carve) {
      setView(view);
      values.set([x, y, 0, radius, carve ? 1 : 0], 20);
      device.queue.writeBuffer(uniforms, 0, values);
      const encoder = device.createCommandEncoder();
      run(encoder, pick, groups.pick, 1);
      const across = Math.ceil((2 * radius + 12) / 4);
      run(encoder, brush, groups.brush, across, across, across);
      device.queue.submit([encoder.finish()]);
      stale = true;
    },
    // Runs some batches of steps and draws. view: {eye, forward, right, up, zoom}, in
    // cells. palette: three colors, each [r, g, b], from no B to the most.
    frame({batches, chemistry, view, palette, fade = 1, shift = 0}) {
      setChemistry(chemistry);
      setView(view);
      values[27] = fade;
      palette.forEach((color, i) =>
        values.set(
          color.map((v) => v ** 2.2),
          28 + i * 4,
        ),
      );
      device.queue.writeBuffer(uniforms, 0, values);
      const {width, height} = canvas;
      device.queue.writeBuffer(
        screen,
        0,
        new Float32Array([width, height, Math.min(width, height), shift]),
      );
      const encoder = device.createCommandEncoder();
      if (stale) {
        copy(encoder, true);
        remakeList(encoder);
        stale = false;
      }
      for (let i = 0; i < batches; i++) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(step);
        for (let j = 0; j < BATCH; j++) {
          pass.setBindGroup(0, groups.step[current]);
          pass.dispatchWorkgroupsIndirect(listed, 0);
          current = 1 - current;
        }
        pass.end();
        clock += BATCH;
        copy(encoder, false);
        remakeList(encoder);
      }
      const render = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      render.setPipeline(draw);
      render.setBindGroup(0, groups.draw);
      render.draw(3);
      render.end();
      const read = !reading;
      if (read) encoder.copyBufferToBuffer(info, 0, readback, 0, 12);
      device.queue.submit([encoder.finish()]);
      stats.clock = clock;
      if (read) {
        reading = true;
        const from = clock;
        readback.mapAsync(GPUMapMode.READ).then(
          () => {
            const [blocks, radius, b] = new Uint32Array(
              readback.getMappedRange(),
            );
            readback.unmap();
            reading = false;
            // a restart may have happened while this was on its way
            if (from <= clock)
              Object.assign(stats, {blocks, radius: radius / 100, b: b / 1000});
          },
          () => {},
        );
      }
    },
  };
};
