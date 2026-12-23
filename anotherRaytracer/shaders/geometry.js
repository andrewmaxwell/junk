// The scene's shapes as the trace shader has them, and finding what a ray
// hits: balls, plates, teapots through their bounding volume hierarchy,
// diamonds by their facets, and fractals (fractals.js) by sphere tracing.

import {fractals} from './fractals.js';

export const geometry = /* wgsl */ `${fractals}
const EPSILON = 1e-3;

// What the scene has. The renderer compiles the shader anew for each mix
// (sceneFeatures in renderer.js), leaving out the code for the rest: even
// code that never runs takes registers, and without it the planet scene is
// 1.4 times as fast.
override HAS_PLATES = true;
override HAS_TEAPOTS = true;
override HAS_DIAMONDS = true;
override HAS_BULBS = true;
/** Distance fields that aren't Mandelbulbs: other fractals and rounded solids */
override HAS_FIELDS = true;
/** Glass or smooth mirrors */
override HAS_SMOOTH = true;
override HAS_PHOTONS = true;
/** Surface detail: bumps and finishes */
override HAS_DETAIL = true;
override HAS_HIERARCHY = true;
override HAS_ENVIRONMENT = true;


// Shapes
const SPHERE = 0;

const PLATE = 1;

const TEAPOT = 2;

const DIAMOND = 3;


/** Packed by packObjects in shapes.js */
struct Shape {
  centerRadius: vec4f,
  normalShape: vec4f,
  uHalf: vec4f,
  vHalf: vec4f,
  colorMaterial: vec4f,
  surface: vec4f, // gloss (glass: index of refraction), roughness, oneSided, sky (glass: haze; plates: hole)
  finish: vec4f, // pattern id, relative feature size, stable seed, reserved
  dimensions: vec4f, // outer half sizes and bevel in unit ball space
}


@group(0) @binding(1) var<storage, read> objects: array<Shape>;

/**
 * The sky's color by direction, for sky domes (skyTable in sky.js), then the
 * teapot (packTeapot in teapot.js), at params.teapotNodes, then the
 * diamond's facets (packDiamond in diamond.js), at params.diamondPlanes. (A buffer of its
 * own would pass WebGPU's default limit of 8 per shader.)
 */
@group(0) @binding(6) var<storage, read> tables: array<vec4f>;



/** Distance to the hit found by the last ray traced */
var<private> hitDist: f32;

/**
 * Where the last ray traced hit, if it was a teapot: which triangle,
 * and how far toward its second and third corners. For a diamond, which
 * facet.
 */
var<private> hitTriangle: u32;

var<private> hitBary: vec2f;


/**
 * Where a ray enters node of the teapot's hierarchy, or 1e30 if it misses it
 * or only gets there after tMax. o is the ray's start and inv 1 / its
 * direction, in the teapot's space.
 */
fn boxEntry(o: vec3f, inv: vec3f, node: u32, tMax: f32) -> f32 {
  let t0 = (tables[params.teapotNodes + 2u * node].xyz - o) * inv;
  let t1 = (tables[params.teapotNodes + 2u * node + 1u].xyz - o) * inv;
  let near = min(t0, t1);
  let far = max(t0, t1);
  let enter = max(max(near.x, near.y), max(near.z, 0.));
  let leave = min(min(far.x, far.y), min(far.z, tMax));
  return select(1e30, enter, enter <= leave);
}


/**
 * Where a ray from o in unit direction d first hits teapot s, if that's
 * before tMax, setting hitTriangle and hitBary; otherwise tMax. It walks the
 * hierarchy of boxes (packTeapot in teapot.js), nearer box first, skipping
 * boxes the ray misses or only reaches past the closest hit so far, and
 * tests the triangles in the boxes it reaches (Möller-Trumbore).
 */
fn intersectTeapot(o: vec3f, d: vec3f, s: Shape, tMax: f32) -> f32 {
  let own = ownSpace(o, d, s);
  let lo = own[0];
  let ld = own[1];
  let inv = 1. / ld;
  var best = tMax;
  // Boxes still to visit. The hierarchy is 18 deep.
  var stack: array<u32, 24>;
  var top = 0u;
  var node = 0u;
  var entry = boxEntry(lo, inv, 0u, best);
  loop {
    if (entry < best) {
      let count = bitcast<u32>(tables[params.teapotNodes + 2u * node + 1u].w);
      let start = bitcast<u32>(tables[params.teapotNodes + 2u * node].w);
      if (count == 0u) {
        let a = boxEntry(lo, inv, start, best);
        let b = boxEntry(lo, inv, start + 1u, best);
        let aFirst = a <= b;
        let far = max(a, b);
        if (far < 1e30) {
          stack[top] = select(start, start + 1u, aFirst);
          top++;
        }
        node = select(start + 1u, start, aFirst);
        entry = min(a, b);
        continue;
      }
      for (var i = start; i < start + count; i++) {
        let k = params.teapotTriangles + 6u * i;
        let e1 = tables[k + 1u].xyz;
        let e2 = tables[k + 2u].xyz;
        let pv = cross(ld, e2);
        let f = 1. / dot(e1, pv);
        let tv = lo - tables[k].xyz;
        let u = dot(tv, pv) * f;
        let qv = cross(tv, e1);
        let v = dot(ld, qv) * f;
        let t = dot(e2, qv) * f;
        if (u >= 0. && v >= 0. && u + v <= 1. && t > EPSILON && t < best) {
          best = t;
          hitTriangle = i;
          hitBary = vec2f(u, v);
        }
      }
    }
    if (top == 0u) { break; }
    top--;
    node = stack[top];
    // Again, since a closer hit may have been found since
    entry = boxEntry(lo, inv, node, best);
  }
  return best;
}


/**
 * Teapot s's normal on triangle tri, at bary: smooth, as the curved patches
 * it was cut from, or the flat triangle's. Both point out of the teapot.
 */
fn teapotNormal(s: Shape, tri: u32, bary: vec2f, curved: bool) -> vec3f {
  let k = params.teapotTriangles + 6u * tri;
  var n = cross(tables[k + 1u].xyz, tables[k + 2u].xyz);
  if (curved) {
    n = tables[k + 3u].xyz * (1. - bary.x - bary.y) + tables[k + 4u].xyz * bary.x + tables[k + 5u].xyz * bary.y;
  }
  return normalize(s.uHalf.xyz * n.x + s.vHalf.xyz * n.y + s.normalShape.xyz * n.z);
}


/**
 * A teapot's or diamond's own space, where it fits in a unit ball: o's
 * position and d's direction there. The direction shrinks with it, so
 * distances along the ray are the same as outside.
 */
fn ownSpace(o: vec3f, d: vec3f, s: Shape) -> array<vec3f, 2> {
  let r = s.centerRadius.w;
  let x = s.uHalf.xyz;
  let y = s.vHalf.xyz;
  let z = s.normalShape.xyz;
  if (isBulb(s) && s.dimensions.w == 1.) {
    let basis = transpose(mat3x3f(x,y,z));
    return array(s.dimensions.xyz + (basis * o)/r, (basis * d)/r);
  }
  let rel = (o - s.centerRadius.xyz) / r;
  return array(vec3f(dot(rel, x), dot(rel, y), dot(rel, z)), vec3f(dot(d, x), dot(d, y), dot(d, z)) / r);
}


/** The diamond has a facet per plane, its normal in xyz and distance in w */
const DIAMOND_FACETS = 73u;

/**
 * Where a ray from o in unit direction d first hits diamond s, if that's
 * before tMax, setting hitTriangle to the facet; otherwise tMax. It's the
 * space inside every facet's plane, so the ray is inside it from when it
 * has crossed into the last of them until it crosses out of the first.
 * From inside, it's where the ray leaves.
 */
fn intersectDiamond(o: vec3f, d: vec3f, s: Shape, tMax: f32) -> f32 {
  let own = ownSpace(o, d, s);
  var enter = 0.;
  var leave = 1e30;
  var enterFacet = 0u;
  var leaveFacet = 0u;
  for (var i = 0u; i < DIAMOND_FACETS; i++) {
    let plane = tables[params.diamondPlanes + i];
    let facing = dot(plane.xyz, own[1]);
    let t = (plane.w - dot(plane.xyz, own[0])) / facing;
    if (facing < 0.) {
      if (t > enter) { enter = t; enterFacet = i; }
    } else if (facing > 0.) {
      if (t < leave) { leave = t; leaveFacet = i; }
    } else if (dot(plane.xyz, own[0]) > plane.w) {
      return tMax;
    }
  }
  if (enter >= leave) { return tMax; }
  var t = enter;
  hitTriangle = enterFacet;
  if (enter <= EPSILON) {
    t = leave;
    hitTriangle = leaveFacet;
  }
  return select(tMax, t, t > EPSILON && t < tMax);
}


/** Diamond s's facet's normal, pointing out */
fn diamondNormal(s: Shape, facet: u32) -> vec3f {
  let n = tables[params.diamondPlanes + facet].xyz;
  return normalize(s.uHalf.xyz * n.x + s.vHalf.xyz * n.y + s.normalShape.xyz * n.z);
}


/** Where a ray hits ball or plate i, or 1e30 if it misses */
fn hitSimple(i: u32, o: vec3f, d: vec3f) -> f32 {
  if (HAS_ENVIRONMENT && i == 0u && params.envWidth > 0u) { return 1e30; }
  let s = objects[i];
  let p = s.centerRadius.xyz - o;
  var t: f32;
  if (!HAS_PLATES || i32(s.normalShape.w) == SPHERE) {
    let r = s.centerRadius.w;
    let b = dot(p, d);
    var det = b * b - dot(p, p) + r * r;
    if (det < 0.) { return 1e30; }
    det = sqrt(det);
    t = b - det;
    if (t <= EPSILON) { t = b + det; }
  } else {
    // Where the ray crosses the plate's plane, if that's within the plate
    // and not in its hole
    let n = s.normalShape.xyz;
    let facing = dot(d, n);
    if (facing == 0. || (s.surface.z > 0. && facing > 0.)) { return 1e30; }
    t = dot(p, n) / facing;
    let h = d * t - p;
    if (
      abs(dot(h, s.uHalf.xyz)) > s.uHalf.w ||
      abs(dot(h, s.vHalf.xyz)) > s.vHalf.w ||
      dot(h, h) < s.surface.w * s.surface.w
    ) { return 1e30; }
  }
  return select(1e30, t, t > EPSILON);
}


/**
 * Where a ray enters node of the objects' hierarchy, or 1e30 if it misses it
 * or only gets there after tMax; like boxEntry
 */
fn objectBoxEntry(o: vec3f, inv: vec3f, node: u32, tMax: f32) -> f32 {
  // Only the box, not the whole node
  let t0 = (objects[params.objectNodes + node].centerRadius.xyz - o) * inv;
  let t1 = (objects[params.objectNodes + node].normalShape.xyz - o) * inv;
  let near = min(t0, t1);
  let far = max(t0, t1);
  let enter = max(max(near.x, near.y), max(near.z, 0.));
  let leave = min(min(far.x, far.y), min(far.z, tMax));
  return select(1e30, enter, enter <= leave);
}


/** Leaf node's kth index, as a float's bits */
fn leafIndex(node: u32, k: u32) -> f32 {
  let q = k / 4u;
  if (q == 0u) { return objects[node].uHalf[k % 4u]; }
  if (q == 1u) { return objects[node].vHalf[k % 4u]; }
  if (q == 2u) { return objects[node].colorMaterial[k % 4u]; }
  return objects[node].surface[k % 4u];
}


/**
 * Index of the closest ball or plate hit by a ray, or -1, by their
 * hierarchy (packHierarchy in shapes.js), nearer box first, as in
 * intersectTeapot. Sets hitDist.
 */
fn intersectHierarchy(o: vec3f, d: vec3f) -> i32 {
  var hit = -1;
  let inv = 1. / d;
  var stack: array<u32, 32>;
  var top = 0u;
  var node = 0u;
  var entry = objectBoxEntry(o, inv, 0u, hitDist);
  loop {
    if (entry < hitDist) {
      let at = params.objectNodes + node;
      let count = bitcast<u32>(objects[at].normalShape.w);
      if (count == 0u) {
        let left = bitcast<u32>(objects[at].centerRadius.w);
        let a = objectBoxEntry(o, inv, left, hitDist);
        let b = objectBoxEntry(o, inv, left + 1u, hitDist);
        let aFirst = a <= b;
        if (max(a, b) < 1e30) {
          stack[top] = select(left, left + 1u, aFirst);
          top++;
        }
        node = select(left + 1u, left, aFirst);
        entry = min(a, b);
        continue;
      }
      // A leaf's objects, one index per channel of its four index vec4s
      for (var k = 0u; k < count; k++) {
        let i = bitcast<u32>(leafIndex(at, k));
        let t = hitSimple(i, o, d);
        if (t < hitDist) {
          hitDist = t;
          hit = i32(i);
        }
      }
    }
    if (top == 0u) { break; }
    top--;
    node = stack[top];
    entry = objectBoxEntry(o, inv, node, hitDist);
  }
  return hit;
}


/**
 * The ray being traced, and the closest object it has hit so far, or -1, at
 * hitDist. Fractals can take a ray hundreds of steps to reach, and the GPU
 * runs pixels in groups that wait for each other, so a ray is traced a few
 * steps at a time (advanceRay), and pixels whose rays are done can go on to
 * their next ones meanwhile. See main in trace.js.
 */
var<private> rayStart: vec3f;
var<private> rayDir: vec3f;
var<private> rayHit: i32;
/** The next teapot, diamond or fractal to test */
var<private> nextBounded: u32;
/** The fractal being marched toward, or NONE */
var<private> marching: u32;

/**
 * Whether rays pause: only for Mandelbulbs, which are slow enough to reach
 * for it to be worth it. Other scenes got a third slower.
 */
override PAUSES = HAS_BULBS;
/** Steps toward a fractal at a time, if rays pause */
const MARCH_STEPS = 16;

/** Starts tracing a ray, testing the balls and plates */
fn startRay(o: vec3f, d: vec3f) {
  rayStart = o;
  rayDir = d;
  rayHit = -1;
  hitDist = 1e30;
  nextBounded = params.objectCount;
  marching = NONE;
  if (HAS_HIERARCHY && params.objectNodes != NONE) {
    rayHit = intersectHierarchy(o, d);
  } else {
    for (var i = 0u; i < params.objectCount; i++) {
      let t = hitSimple(i, o, d);
      if (t < hitDist) {
        hitDist = t;
        rayHit = i32(i);
      }
    }
  }
}

/** Traces the ray further. True once rayHit and hitDist are what it hits. */
fn advanceRay() -> bool {
  let end = params.objectCount + params.boundedCount;
  // Teapots, diamonds and fractals, in a loop of their own: a third kind of shape in
  // startRay's loop made every scene 8% slower, teapots or not.
  while (marching == NONE && nextBounded < end) {
    let i = nextBounded;
    nextBounded++;
    let s = objects[i];
    // Each fits in its ball, so only rays that hit that, before anything
    // closer, look further
    let p = s.centerRadius.xyz - rayStart;
    let r = s.centerRadius.w;
    let b = dot(p, rayDir);
    let det = b * b - dot(p, p) + r * r;
    if (det >= 0. && b + sqrt(det) > EPSILON && b - sqrt(det) < hitDist) {
      let kind = i32(s.normalShape.w);
      if (isField(s)) {
        if (startMarch(rayStart, rayDir, s, hitDist)) { marching = i; }
      } else {
        var t = hitDist;
        if (HAS_DIAMONDS && kind == DIAMOND) {
          t = intersectDiamond(rayStart, rayDir, s, hitDist);
        } else if (HAS_TEAPOTS) {
          t = intersectTeapot(rayStart, rayDir, s, hitDist);
        }
        if (t < hitDist) {
          hitDist = t;
          rayHit = i32(i);
        }
      }
    }
  }
  if ((HAS_BULBS || HAS_FIELDS) && marching != NONE) {
    let s = objects[marching];
    var done = false;
    for (var k = 0; (k < MARCH_STEPS || !PAUSES) && !done; k++) { done = stepMarch(s); }
    if (!done) { return false; }
    if (march.crossed > 0.) {
      hitDist = (march.enter + march.before) * s.centerRadius.w;
      rayHit = i32(marching);
    }
    marching = NONE;
    if (nextBounded < end) { return false; }
  }
  if (HAS_ENVIRONMENT && rayHit < 0 && params.envWidth > 0u) {
    hitDist = objects[0].centerRadius.w;
    rayHit = 0;
  }
  return true;
}

/** Index of the closest object hit by a ray, or -1. Sets hitDist. */
fn intersect(o: vec3f, d: vec3f) -> i32 {
  startRay(o, d);
  while (!advanceRay()) {}
  return rayHit;
}


/** A unit vector perpendicular to the unit vector w */
fn perpendicular(w: vec3f) -> vec3f {
  return normalize(select(vec3f(0., -w.z, w.y), vec3f(w.z, 0., -w.x), abs(w.x) > 0.1));
}


/** The unit vector at angle acos(cosA) from the unit axis w, rotated phi around it. */
fn directionAround(w: vec3f, cosA: f32, phi: f32) -> vec3f {
  // u and v are perpendicular to w and each other
  let u = perpendicular(w);
  let v = cross(w, u);
  let sinA = sqrt(max(0., 1. - cosA * cosA));
  return (u * cos(phi) + v * sin(phi)) * sinA + w * cosA;
}


fn isPlate(s: u32) -> bool {
  return HAS_PLATES && i32(objects[s].normalShape.w) == PLATE;
}
`;
