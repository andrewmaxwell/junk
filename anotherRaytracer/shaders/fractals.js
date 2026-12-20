// Fractals, Menger sponges and Mandelbulbs, found by sphere tracing their
// distance estimates. fractal.js has the same, for picking.

import {TETRA, OCTA, FLAKE, JULIA, BULB_STRIDE} from '../fractal.js';
export const fractals = /* wgsl */ `
const SPONGE = 4;

const MANDELBULB = 5;
const BOX = 6;
const TORUS = 9;

/** Half a sponge's side, in its unit ball: its corners just inside */
const SPONGE_HALF = 0.57;

/** How far the Mandelbulb's own space reaches across its unit ball */
const BULB_REACH = 1.3;

const BULB_ITERATIONS = 8;

fn isPlanet(s: Shape) -> bool {
  return params.atmosphere.w > 0. && i32(s.finish.z) == params.planetId && i32(s.normalShape.w) == MANDELBULB;
}

/**
 * A ray hits a fractal where it gets this close to it, in world units:
 * well inside the EPSILON the next ray starts off the surface
 */
const FRACTAL_HIT = 2.5e-4;

/**
 * Mandelbulbs are hit within half a pixel (a quarter on Final planets),
 * but no farther than BULB_HIT and no closer than BULB_FINEST, as fractions
 * of their radius. Finer than a pixel wouldn't show, and their distance
 * estimate creeps up on the surface, so finer takes many more steps. Below
 * BULB_FINEST, 32-bit floats blur the distance's differences, and so the
 * normals. They're never glass, so rays don't need to start on the right
 * side of it, only leave it.
 */
const BULB_HIT = 1e-3;
const BULB_FINEST = 1e-6;
const PLANET_FINEST = 4e-7;

/** Steps before a ray gives up: one that only grazes it */
const FRACTAL_STEPS = 300;
const BULB_STEPS = 1000;

/**
 * How far rays leaving a surface at p start off it: EPSILON, or less off a
 * Mandelbulb seen close up, twice the distance it's hit within, so rays
 * don't skip over detail smaller than that and close-ups keep the shadows
 * in their crevices. Rays can leave it from so close because a hit must be
 * approaching.
 */
fn surfaceLift(s: Shape, p: vec3f) -> f32 {
  if (i32(s.normalShape.w) != MANDELBULB) { return EPSILON; }
  return min(EPSILON, 2. * bulbHit(length(p - params.camPos), s.centerRadius.w));
}

/**
 * How close a ray must get to a Mandelbulb of radius r, dist from the
 * camera along its path. Final uses a tent filter and traces finer ridges
 * and their shadows on planets once navigation stops.
 */
fn bulbHit(dist: f32, r: f32) -> f32 {
  let pixel = length(params.camUp) / f32(params.height);
  let fraction = select(0.5, 0.25, params.tent != 0u && params.atmosphere.w > 0.);
  let finest = select(BULB_FINEST, PLANET_FINEST, params.atmosphere.w > 0.);
  return clamp(fraction * dist * pixel, finest * r, BULB_HIT * r);
}


/**
 * Signed distance from p to a Menger sponge filling the cube from -1 to 1,
 * with this many levels of holes: negative inside. Exact outside, and
 * inside, never more than the distance to the surface and only 0 on it, so
 * rays can march through glass sponges too. Each level carves crosses of
 * square tunnels a third as wide through each of the cells the last one
 * left. (Inigo Quilez's, but measuring each level's distance to its own
 * tunnels' walls, not also to its cells' middles, which was the same
 * outside, but inside put walls where there were none.)
 */
fn spongeDistance(p: vec3f, levels: i32) -> f32 {
  let q = abs(p) - 1.;
  var d = min(max(q.x, max(q.y, q.z)), 0.) + length(max(q, vec3f(0.)));
  var scale = 1.;
  for (var i = 0; i < levels; i++) {
    let a = p * scale - 2. * floor(p * scale / 2.) - 1.;
    scale *= 3.;
    let r = 3. * abs(a) - 1.;
    let tunnels = min(max(r.x, r.y), min(max(r.y, r.z), max(r.z, r.x)));
    d = max(d, (tunnels - 1.) / scale);
  }
  return d;
}


/**
 * Orbit traps from the last bulbDistance: how close z came, over its
 * iterations, to the planes through the origin (xyz) and to the origin
 * itself (w, squared). Points near each other on the surface have similar
 * orbits, so these change smoothly across it and color it in bands that
 * follow its structure, as they do the Mandelbrot set. See fractalColor.
 */
var<private> bulbTrap: vec4f;

/** Whether the last bulbDistance's point never escaped: inside the bulb */
var<private> bulbInside: bool;

/** Most halvings of a step that landed inside a Mandelbulb */
const CROSSING_HALVINGS = 24;

/**
 * Distance from p to the Mandelbulb of this power, at most: the Mandelbrot
 * set's z -> z^2 + c in 3D, raising a point to a power by multiplying its
 * angles from the vertical and around it. Negative inside, though only
 * roughly, so Mandelbulbs can't be glass. y is up, its axis of symmetry.
 */
fn bulbDistance(p: vec3f, power: f32) -> f32 {
  var z = p;
  var dr = 1.;
  var r = length(z);
  bulbTrap = vec4f(abs(z), r * r);
  for (var i = 0; i < BULB_ITERATIONS && r <= 2.; i++) {
    r = max(r,1e-15);
    let theta = atan2(length(z.xz), z.y) * power;
    let phi = atan2(z.z, z.x) * power;
    dr = pow(r, power - 1.) * power * dr + 1.;
    z = pow(r, power) * vec3f(sin(theta) * cos(phi), cos(theta), sin(theta) * sin(phi)) + p;
    r = length(z);
    bulbTrap = min(bulbTrap, vec4f(abs(z), r * r));
  }
  bulbInside = r <= 2.;
  return 0.5 * log(max(r,1e-15)) * r / dr;
}


const TETRA = ${TETRA};
const OCTA = ${OCTA};
const FLAKE = ${FLAKE};
const JULIA = ${JULIA};

// Match foldedDistance in fractal.js. Keep all folds in local space.
fn foldedDistance(kind: i32, p: vec3f, levels: i32) -> f32 {
  if (kind == JULIA) {
    var q = vec4f(1.65*p,0.);
    var derivative = 1.;
    for(var i=0; i<=levels; i++) {
      let r = length(q);
      if (r>4. || i==levels) {
        return 0.5*r*log(max(r,1e-8))/(1.65*max(derivative,1e-8));
      }
      derivative *= 2.*r;
      q = vec4f(q.x*q.x-dot(q.yzw,q.yzw), 2.*q.x*q.yzw) + vec4f(-0.2,0.7,0.,0.1);
    }
  }
  var q = p;
  var scale = 1.;
  var nearest = 1e20;
  for(var i=0; i<=levels; i++) {
    if(kind==TETRA) {
      if(q.x+q.y<0.) {q=vec3f(-q.y,-q.x,q.z);}
      if(q.x+q.z<0.) {q=vec3f(-q.z,q.y,-q.x);}
      if(q.y+q.z<0.) {q=vec3f(q.x,-q.z,-q.y);}
      if(i==levels) {
        let a = min(q.x+q.y+q.z,q.x-q.y-q.z);
        let b = min(q.y-q.x-q.z,q.z-q.x-q.y);
        return (-min(a,b)-0.57)*scale*0.57735027;
      }
      q = 2.*q-0.57;
      scale *= 0.5;
    } else {
      q=abs(q);
      if(q.x<q.y) {q=q.yxz;}
      if(q.x<q.z) {q=q.zyx;}
      if(kind==OCTA) {
        if(i==levels) {return (q.x+q.y+q.z-0.99)*scale*0.57735027;}
        q=2.*q-vec3f(0.99,0.,0.);
        scale *= 0.5;
      } else {
        nearest=min(nearest,(length(q)-0.33)*scale);
        q=3.*q-vec3f(1.32,0.,0.);
        scale /= 3.;
      }
    }
  }
  return nearest;
}

fn boundedDistance(p: vec3f, s: Shape) -> f32 {
  let kind = i32(s.normalShape.w);
  if (kind >= TETRA) {return foldedDistance(kind,p,clamp(i32(s.uHalf.w),0,18));}
  if (kind >= BOX) {
    let b = s.dimensions.w;
    if (kind == BOX) {
      let q = abs(p) - s.dimensions.xyz + b;
      return length(max(q,vec3f(0.))) + min(max(max(q.x,q.y),q.z),0.) - b;
    }
    let q = vec2f(length(p.xz),abs(p.y)) - s.dimensions.xy + b;
    if (kind == TORUS) { return length(q) - b; }
    // A capsule is a cylinder with the rim rounded all the way to its axis.
    return length(max(q,vec2f(0.))) + min(max(q.x,q.y),0.) - b;
  }
  if (i32(s.normalShape.w) == MANDELBULB) {
    return bulbDistance(p * BULB_REACH, s.uHalf.w) / BULB_REACH;
  }
  return spongeDistance(p / SPONGE_HALF, i32(s.uHalf.w)) * SPONGE_HALF;
}


/**
 * Where a ray from o in unit direction d first hits distance field s, if that's
 * before tMax; otherwise tMax. It steps through its ball by the distance
 * to the surface, on whichever side the ray starts, so from inside glass
 * it finds where the ray leaves. A hit is where it gets close while
 * approaching, so a ray leaving the surface at a glancing angle doesn't
 * hit where it started.
 */
fn intersectDistance(o: vec3f, d: vec3f, s: Shape, tMax: f32) -> f32 {
  let r = s.centerRadius.w;
  let own = ownSpace(o, d, s);
  // In its own space, with a unit direction: own distances are r times
  // smaller than the world's
  let u = own[1] * r;
  let b = dot(own[0], u);
  let det = b * b - dot(own[0], own[0]) + 1.;
  if (det < 0.) { return tMax; }
  let enter = max(0., -b - sqrt(det));
  let leave = min(-b + sqrt(det), tMax / r);
  // Marching from where it enters the ball, not from o, which may be far
  // off, so 32-bit floats keep their precision near the surface
  let start = own[0] + u * enter;
  let side = select(1., -1., enter == 0. && boundedDistance(start, s) < 0.);
  let bulb = i32(s.normalShape.w) == MANDELBULB;
  // How far the ray's path has come from the camera: from a bounce, about
  // as far as the camera sees o, plus this ray's way
  let behind = length(o - params.camPos);
  let steps = select(FRACTAL_STEPS, BULB_STEPS, bulb);
  var tolerance = select(FRACTAL_HIT, max(FRACTAL_HIT, 0.0002*r), i32(s.normalShape.w)==JULIA);
  var t = 0.;
  var before = 0.;
  var last = 1e30;
  for (var i = 0; i < steps && enter + t < leave; i++) {
    if (bulb) { tolerance = bulbHit(behind + (enter + t) * r, r); }
    let dist = side * boundedDistance(start + u * t, s) * r;
    // Close up, a Mandelbulb's distance can overstate several times over,
    // so a step can land inside it, where the distance means nothing.
    // Halve the step back to where the ray crossed in.
    if (bulb && bulbInside && i > 0) {
      var outside = before;
      var inside = t;
      for (var k = 0; k < CROSSING_HALVINGS && (inside - outside) * r > tolerance; k++) {
        let mid = 0.5 * (outside + inside);
        _ = boundedDistance(start + u * mid, s);
        if (bulbInside) { inside = mid; } else { outside = mid; }
      }
      return (enter + outside) * r;
    }
    if (dist < tolerance && dist <= last && i > 0) { return (enter + t) * r; }
    last = dist;
    before = t;
    t += max(dist * select(1., ${BULB_STRIDE}, bulb), tolerance) / r;
  }
  return tMax;
}


/**
 * The surface normal at p, pointing out: which way its distance grows,
 * from its distance at the corners of a tiny tetrahedron around p. In a
 * loop, so the distance's code is in the shader once, not four times,
 * which made every scene slower.
 */
fn distanceNormal(s: Shape, p: vec3f) -> vec3f {
  let q = ownSpace(p, vec3f(0.), s)[0];
  let r = s.centerRadius.w;
  let bulb = 0.5 * bulbHit(length(p - params.camPos), r) / r;
  let base = select(0.5 * FRACTAL_HIT / r, bulb, i32(s.normalShape.w) == MANDELBULB);
  let h = select(base,max(base,0.0001),i32(s.normalShape.w)==JULIA);
  // Central differences cancel the tetrahedron's directional bias at
  // extreme magnification. Don't let the stencil collapse below float noise.
  if (isPlanet(s) && h < 1e-6) {
    let stepSize = max(4e-7,h);
    var grad = vec3f(0.);
    for (var i=0; i<3; i++) {
      var delta = vec3f(0.);
      delta[i] = stepSize;
      let plus = boundedDistance(q+delta,s);
      grad[i] = plus - boundedDistance(q-delta,s);
    }
    if (dot(grad,grad)>1e-30) {
      return normalize(s.uHalf.xyz*grad.x+s.vHalf.xyz*grad.y+s.normalShape.xyz*grad.z);
    }
  }
  var corners = array(vec3f(1., -1., -1.), vec3f(-1., -1., 1.), vec3f(-1., 1., -1.), vec3f(1., 1., 1.));
  var n = vec3f(0.);
  for (var i = 0; i < 4; i++) {
    n += corners[i] * boundedDistance(q + corners[i] * h, s);
  }
  if (dot(n,n) < 1e-30) { return s.normalShape.xyz; }
  return normalize(s.uHalf.xyz * n.x + s.vHalf.xyz * n.y + s.normalShape.xyz * n.z);
}
`;
