// The path tracer: each dispatch adds samples for every pixel to running
// sums, which the display shader divides by the sample count. Its WGSL is
// in pieces, one file each, joined here into one module, so each piece can
// use the others' functions and constants.

import {common} from './common.js';
import {detail} from './detail.js';
import {fog} from './fog.js';
import {geometry} from './geometry.js';
import {lights} from './lights.js';
import {materials} from './materials.js';
import {photonGrid} from './photons.js';
import {random} from './random.js';

export const traceShader = /* wgsl */ `${common}${random}${geometry}${lights}${fog}${materials}${detail}${photonGrid}
const PI = 3.14159265359;

/** Per pixel: summed color, and in w the sample count */
@group(0) @binding(2) var<storage, read_write> sums: array<vec4f>;

/**
 * Two per pixel. First, summed squared color, each channel separately, for
 * estimating noise. Second, the brightest individual sample in rgb.
 * The two w components store the summed
 * squares and sum of each frame's average brightness from photons, for
 * the tile shader: a frame's samples all gather from the same photons, so
 * they agree with each other more than with other frames'. (Separate
 * buffers would pass WebGPU's default limit of 8 per shader.)
 */
@group(0) @binding(3) var<storage, read_write> moments: array<vec4f>;

/** Caustic photons, from shaders/photons.js; see photonGrid */
@group(0) @binding(5) var<storage, read> photonMap: array<u32>;

/** Per tile: 1 if it still needs samples. Written by tileShader. */
@group(0) @binding(4) var<storage, read> tiles: array<u32>;

/**
 * For the denoiser, per pixel: the summed color (in rgb) of what each sample
 * first saw, and its normal (xyz) and distance (w). See guideAlbedo. In
 * albedoSums' w, not summed: the object the camera sees there, for
 * outlining it, or -1. (A buffer of its own would pass WebGPU's default
 * limit of 8 per shader.)
 */
@group(0) @binding(7) var<storage, read_write> albedoSums: array<vec4f>;

@group(0) @binding(8) var<storage, read_write> normalDepthSums: array<vec4f>;

/** The current sample's light from photons */
var<private> photonLight: vec3f;

/**
 * What the current sample first saw, for the denoiser: the first surface
 * that isn't a smooth mirror, seen through any that are (or the last of
 * those, if the path scatters in fog first). Its color, its normal facing
 * the camera, and how far the path went to get there. Neighboring pixels
 * that saw the same surface can share their light; ones that didn't can't.
 */
var<private> guideAlbedo: vec3f;

var<private> guideNormal: vec3f;

var<private> guideDepth: f32;

/** Whether the guide is settled for this sample */
var<private> guided: bool;

/** The first object the current sample hit, or NONE */
var<private> firstHit: u32;

/** Scale factor that caps a bounced-light contribution at maxIndirect. */
fn indirectScale(c: vec3f) -> f32 {
  let brightest = max(c.r, max(c.g, c.b));
  return select(1., params.maxIndirect / brightest, brightest > params.maxIndirect);
}

/**
 * Light from this frame's photons landing near p on surface s, toward the
 * viewer in direction v: each photon's power, scattered by the paint as
 * light from where it came from would be, spread over the circle of
 * params.photonRadius around p (a progressive photon map). Only photons on
 * the same side of a surface facing the same way, so light doesn't leak
 * around corners or through walls. ns is the bumps' normal, n the smooth
 * one, and nl the real surface's, all facing the viewer. Not by the glossy
 * coat or metal, unless it's rough (photonsGloss): their sharp reflections
 * would need far more photons, so paths from the camera find that light, as
 * for any other. Except lasers', which paths from the camera never find. Lasers' photons are stored at
 * every bounce, so they already carry all of a laser's light that reaches
 * here, bounced or not: they're only gathered if lasers is true, at the
 * first surface the camera sees, and later gathers would count them again.
 */
fn gatherPhotons(s: u32, p: vec3f, surf: Surface, nl: vec3f, v: vec3f, lasers: bool) -> vec3f {
  let r = params.photonRadius;
  var sum = vec3f(0.);
  // The eight cells within r of p
  let first = photonCell(p - r);
  for (var k = 0; k < 8; k++) {
    let cell = first + vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    var i = photonMap[photonHash(cell)];
    while (i != 0u) {
      let start = photonStart(i - 1u);
      i = photonMap[start + 3u];
      let q = bitcast<vec3f>(vec3u(photonMap[start], photonMap[start + 1u], photonMap[start + 2u]));
      // Other cells can share this one's list
      if (any(photonCell(q) != cell)) { continue; }
      let gap = q - p;
      if (dot(gap, gap) > r * r) { continue; }
      let normal = bitcast<vec3f>(vec3u(photonMap[start + 12u], photonMap[start + 13u], photonMap[start + 14u]));
      if (dot(normal, nl) < 0.9) { continue; }
      let l = -bitcast<vec3f>(vec3u(photonMap[start + 8u], photonMap[start + 9u], photonMap[start + 10u]));
      if (dot(l, nl) <= 0. || dot(l,surf.normal) <= 0.) { continue; }
      let laser = photonMap[start + 7u] != 0u;
      if (laser && !lasers) { continue; }
      var bsdf: vec3f;
      evalSurface(s, surf, v, l, &bsdf);
      sum += select(evalPaint, bsdf, laser || photonsGloss(s)) * bitcast<vec3f>(vec3u(photonMap[start + 4u], photonMap[start + 5u], photonMap[start + 6u]));
    }
  }
  return sum / (PI * r * r);
}

/**
 * Light from this frame's photons scattered in fog or haze near p, toward a
 * viewer looking in direction d: each photon's power, scattered by the
 * phase function, spread over the ball of params.photonRadius around p, and
 * over the medium's densities, since denser fog stops more photons there for
 * the same light passing through (volumetric photon mapping). Lasers' only
 * if lasers is true, as in gatherPhotons.
 */
fn gatherVolumePhotons(p: vec3f, d: vec3f, densities: vec3f, lasers: bool) -> vec3f {
  let r = params.photonRadius;
  var sum = vec3f(0.);
  let first = photonCell(p - r);
  for (var k = 0; k < 8; k++) {
    let cell = first + vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    var i = photonMap[photonHash(cell)];
    while (i != 0u) {
      let start = photonStart(i - 1u);
      i = photonMap[start + 3u];
      // Surface photons have a normal; these don't
      if (photonMap[start + 12u] != 0u || photonMap[start + 13u] != 0u || photonMap[start + 14u] != 0u) { continue; }
      if (!lasers && photonMap[start + 7u] != 0u) { continue; }
      let q = bitcast<vec3f>(vec3u(photonMap[start], photonMap[start + 1u], photonMap[start + 2u]));
      if (any(photonCell(q) != cell)) { continue; }
      let gap = q - p;
      if (dot(gap, gap) > r * r) { continue; }
      let w = bitcast<vec3f>(vec3u(photonMap[start + 8u], photonMap[start + 9u], photonMap[start + 10u]));
      sum += phase(w, -d).rgb * bitcast<vec3f>(vec3u(photonMap[start + 4u], photonMap[start + 5u], photonMap[start + 6u]));
    }
  }
  return sum / (4. / 3. * PI * r * r * r * max(densities, vec3f(1e-30)));
}

// Short, bounded random walk inside the bulb. The distance estimator isn't
// signed reliably inside, so test escape membership along each free flight.
// A zero length means we couldn't resolve an exit: keep local reflection.
fn mineralWalk(obj: Shape, p: vec3f, n: vec3f, lift: f32) -> vec4f {
  let mean = obj.centerRadius.w * 0.00055;
  let u = rand2();
  var travel = directionAround(-n, sqrt(1.-u.x),2.*PI*u.y);
  var q = p - n*lift;
  _ = boundedDistance(ownSpace(q,vec3f(0.),obj)[0],obj);
  if (!bulbInside) { return vec4f(p,0.); }
  var path = 0.;
  for (var bounce=0; bounce<6; bounce++) {
    let flight = -mean * log(max(1e-7,1.-rand()));
    let delta = travel * (flight / 4.);
    for (var j=0;j<4;j++) {
      let probe = q+delta;
      _ = boundedDistance(ownSpace(probe,vec3f(0.),obj)[0],obj);
      if (!bulbInside) {
        var lo = q;
        var hi = probe;
        for (var k=0; k<8 && length(hi-lo)>lift*0.5;k++) {
          let mid = (lo+hi)*0.5;
          _ = boundedDistance(ownSpace(mid,vec3f(0.),obj)[0],obj);
          if (bulbInside) { lo=mid; } else { hi=mid; }
        }
        return vec4f(hi,path+length(hi-q));
      }
      path += flight/4.;
      q = probe;
    }
    travel = directionAround(travel, 2.*rand()-1.,2.*PI*rand());
  }
  return vec4f(p,0.);
}

/**
 * Light waiting on a shadow ray, to find whether anything is between it and
 * where it would scatter toward the camera
 */
struct Shadow {
  start: vec3f,
  dir: vec3f,
  light: u32,
  /** What it adds to color if nothing blocks it */
  c: vec3f,
  /** Whether it's direct light, which isn't clamped */
  direct: bool,
  /** How far the ray has gone, through panes */
  dist: f32,
  panes: i32,
}
/** This bounce's: at most one for fog the ray passes, and one for what it hits */
var<private> shadows: array<Shadow, 2>;
var<private> shadowCount: u32;

/**
 * Light too dim to see, as from most of rough metal, which only shows a
 * small sun near its mirror reflection, only sometimes gets a shadow ray,
 * and counts for more when it does, so the average stays right. This is how
 * bright, in display brightness, it must be to always get one.
 */
const SHADOW_WORTH = 0.1;

/** Starts tracing the last shadow ray in the queue, from where it got to */
fn startShadow() {
  let s = shadows[shadowCount - 1u];
  startRay(s.start + s.dir * s.dist, s.dir);
}

/** What the last shadow ray hit: adds its light, or sends it on through a pane */
fn finishShadow() {
  let i = shadowCount - 1u;
  let s = shadows[i];
  let dist = s.dist + hitDist;
  shadowCount = i;
  if (rayHit == i32(s.light)) {
    // Less what fog on the way scatters
    let c = s.c * fogTransmittance(s.start, s.dir, dist);
    color += tint * c * select(indirectScale(c), 1., s.direct);
  } else if (params.paneCount > 0u && rayHit >= 0 && s.panes < 7 && seesThrough(u32(rayHit))) {
    // Panes tint it, and reflect some
    let pane = u32(rayHit);
    shadows[i].c = s.c * (1. - paneReflectance(pane, s.dir)) * objects[pane].colorMaterial.rgb;
    shadows[i].dist = dist;
    shadows[i].panes = s.panes + 1;
    shadowCount = i + 1u;
  }
}

/** Sends a shadow ray from start along ls, from sampleLight, for light worth c to the camera */
fn castShadow(start: vec3f, ls: vec4f, light: u32, c: vec3f) {
  let chance = min(1., peak(c) * params.exposure / SHADOW_WORTH);
  if (rand() >= chance) { return; }
  shadows[shadowCount] = Shadow(start, ls.xyz, light, c / chance, seenByCamera, 0., 0);
  shadowCount++;
  // Unless it may pause, trace it now. The bounce has already noted what its
  // own ray hit.
  while (!PAUSES && shadowCount > 0u) {
    startShadow();
    while (!advanceRay()) {}
    finishShadow();
  }
}

// The path being followed from the camera. It's kept here rather than in a
// function, so each pixel can start its next sample as soon as its last
// path ends (see main).

var<private> o: vec3f;
var<private> d: vec3f;
// Light gathered so far
var<private> color: vec3f;
// Throughput: the fraction of light arriving at the current hit that makes
// it back to the camera, after all the surfaces it has bounced off so far
var<private> through: vec3f;
// True until the path hits a diffuse surface or scatters in fog
var<private> seenByCamera: bool;
// Nonzero when a diffuse surface or fog randomly picked this ray's
// direction: the probability density it picked it with
var<private> bouncePdf: f32;
// Once the path refracts through glass, the one wavelength it follows from
// then on (0 before), and that wavelength's color. Light is multiplied by
// the color after clamping, so clamping doesn't change its hue.
var<private> wavelength: f32;
var<private> tint: vec3f;
// How far the path has gone while seenByCamera, through mirrors and glass
var<private> cameraDist: f32;
// lightGuessTotal where the path last picked a light, for when its bounce
// from there hits one
var<private> bounceTotal: f32;
// How far that bounce has gone straight through panes since
var<private> passed: f32;
// lightGuessTotal along the current ray, for equiangular sampling
var<private> rayTotal: f32;
// Which glass ball the path is inside, or -1
var<private> inside: i32;
// How light is split with the photons (shaders/photons.js), which carry
// light that reaches a surface or fog through glass or off smooth
// mirrors, so it isn't counted twice. The first params.gathers surfaces
// and points in fog the path scatters off gather them. 0 until the first, if
// the camera reaches it through nothing but glass and mirrors; 1 after
// bouncing off one; 2 once glass or mirrors follow, when the photons
// brought the light that the surface's paint scatters, and the path only
// counts its gloss's share, glossyShare; 3 after the last gather, or
// without photons, when everything is the path's.
var<private> causticState: u32;
var<private> gathers: u32;
var<private> glossyShare: vec3f;
// How many bounces it has made, or -1 before its first ray lands
var<private> depth: i32;

/** Whether the path goes on after its last bounce */
var<private> alive: bool;
/** Whether the ray being traced is still on its way, rather than the path's next one yet to start */
var<private> onItsWay: bool;

/** Starts a path from the camera */
fn startPath(origin: vec3f, direction: vec3f) {
  o = origin;
  d = direction;
  color = vec3f(0.);
  through = vec3f(1.);
  seenByCamera = true;
  bouncePdf = 0.;
  wavelength = 0.;
  tint = vec3f(1.);
  cameraDist = 0.;
  bounceTotal = 0.;
  passed = 0.;
  rayTotal = 0.;
  inside = -1;
  causticState = 0u;
  gathers = 0u;
  glossyShare = vec3f(1.);
  depth = -1;
  shadowCount = 0u;
  onItsWay = false;
}

/**
 * Scatters the path off what its ray hit, or fog on the way, adding the
 * light found there to color, or queuing shadow rays to find it, and aims
 * its next ray. False once the path has ended.
 */
fn bounce() -> bool {
  let hit = rayHit;
  let end = hitDist;
  let tri = hitTriangle;
  let bary = hitBary;
  // A distance field normal takes four distance estimates, so it's found once,
  // here, for both uses below
  var fieldNormal = vec3f(0.);
  if (hit >= 0 && isField(objects[u32(hit)])) {
    fieldNormal = distanceNormal(objects[u32(hit)], o + d * end);
  }
  if (seenByCamera) { cameraDist += end; }
  if (depth == 0) { firstHit = select(NONE, u32(hit), hit >= 0); }
  let guideHit = !guided && hit >= 0;
  if (guideHit) {
    let g = objects[u32(hit)];
    var gn = g.normalShape.xyz;
    if (i32(g.normalShape.w) == SPHERE) { gn = normalize(o + d * end - g.centerRadius.xyz); }
    if (HAS_TEAPOTS && i32(g.normalShape.w) == TEAPOT) { gn = teapotNormal(g, tri, bary, true); }
    if (HAS_DIAMONDS && i32(g.normalShape.w) == DIAMOND) { gn = diamondNormal(g, tri); }
    if (isField(g)) { gn = fieldNormal; }
    guideNormal = faceForward(gn, d, gn);
    // Lights are far brighter than any surface color; their hue will do
    guideAlbedo = g.colorMaterial.rgb / max(1., peak(g.colorMaterial.rgb));
    guideDepth = cameraDist;
    // Through mirrors, but not glass: whether a path through glass
    // reflects or refracts, and which way its wavelength bends, is random,
    // so what's behind it would be a noisy guide
    guided = !isSmooth(u32(hit)) || i32(g.colorMaterial.w) == GLASS;
  }
  // Fog fills the scene, out to its farthest surfaces, not all of space: a
  // ray that hits nothing has left it. Otherwise rays escaping an open
  // scene would wander on through endless fog, far from any light, which
  // took most of the time in foggy scenes and added nothing visible.
  // Or in hazy glass, its haze, where no light shines straight in. An
  // atmosphere is bounded already, so rays that leave the scene cross it,
  // and the sky over a planet glows.
  let densities = mediumDensities(inside);
  let atmosphere = params.atmosphere.w > 0. && inside < 0;
  let foggy = any(densities > vec3f(0.)) && (hit >= 0 || atmosphere);
  // Where fog along this ray can be
  let fogEnd = select(end, fogSpan(o, d, end).y, atmosphere);
  let fogLit = foggy && inside < 0 && params.sampling != 2u && params.lightCount > 0u;
  // Only on rays the camera sees directly, where the glow around lights
  // shows the most. Later bounces aren't worth the extra shadow ray.
  let equiangular = fogLit && seenByCamera && fogEnd > 0.;

  // Direct light on the fog along this ray, at a distance picked by
  // equiangular sampling. Scattering in the fog below finds it too, so
  // the two are weighted by how likely each was to pick that distance
  // (with that light): equiangular wins near small lights, and scattering
  // in dense fog, where light doesn't get far.
  if (equiangular) {
    let u = rand2();
    rayTotal = lightGuessTotal(o, d, true);
    let light = pickLight(o, d, true, u.x, rayTotal);
    let eq = sampleEquiangular(o, d, fogEnd, light, u.y);
    let p = o + d * eq.x;
    let ls = sampleLight(p, light);
    if (ls.w > 0.) {
      let pick = lightPickProb(p, vec3f(0.), false, light, lightGuessTotal(p, vec3f(0.), false));
      // How much gets this far, and the fog's density there. In uneven fog,
      // the scattering below is weighed against this by how likely it
      // would be to stop here in even fog of the density here: not its
      // true chance, which isn't known, but any weights that both sides
      // agree on keep the sum right.
      let transmittance = fogTransmittance(o, d, eq.x);
      let local = densities * fogWisp(p);
      let pdf = lightPickProb(o, d, true, light, rayTotal) * eq.y;
      let scatterPdf = fogScatterPdf(local, exp(-densities * eq.x)) * pick;
      var weight = powerHeuristic(pdf, scatterPdf);
      let ph = phase(d, ls.xyz);
      if (params.sampling == 0u) { weight *= powerHeuristic(pick / ls.w, ph.w); }
      let scattered = transmittance * local * FOG_ALBEDO;
      let c = through * emitted(light, ls.xyz) * scattered * (ph.rgb * weight * ls.w / pdf);
      castShadow(p, ls, light, c);
    }
  }

  // Fog: the ray scatters after a random distance, sooner in denser fog.
  // If that's before what it hit, it scatters instead of getting there.
  // With blue fog, each channel has its own density; the distance is
  // picked using one of them at random, and the throughput corrects for
  // how likely the others were to stop there or get past it.
  var fogDist = 1e30;
  // The fog's density where it scatters
  var local = densities;
  if (foggy && inside < 0 && unevenFog()) {
    let scatter = sampleUnevenFog(o, d, end);
    through *= scatter.weight;
    fogDist = scatter.dist;
    local = scatter.local;
  } else if (foggy) {
    let u = rand2();
    let density = densities[min(u32(u.y * 3.), 2u)];
    fogDist = -log(1. - u.x) / density;
    // The max()es keep it from being 0 / 0, which is NaN, when so little
    // light gets that far that it rounds to 0 in every channel
    if (fogDist < end) {
      let transmittance = exp(-densities * fogDist);
      through *= densities * transmittance / max(fogScatterPdf(densities, transmittance), 1e-30);
    } else {
      let transmittance = exp(-densities * end);
      through *= transmittance / max(dot(transmittance, vec3f(1. / 3.)), 1e-30);
    }
  }
  through *= glassTransmittance(inside, min(fogDist, end));
  if (fogDist < end) {
    // Fog absorbs some light. After a few bounces, end the path with that
    // probability instead, so survivors don't get dimmer.
    if (depth < 5) {
      through *= mediumAlbedo(inside);
    } else if (rand() >= mediumAlbedo(inside)) {
      return false;
    }
    let p = o + d * fogDist;

    // Direct light, as for diffuse surfaces below, weighted against the
    // equiangular sample above if there was one. The phase PDF also competes
    // with the light sample.
    if (fogLit) {
      bounceTotal = lightGuessTotal(p, vec3f(0.), false);
      let light = pickLight(p, vec3f(0.), false, rand2().x, bounceTotal);
      let pick = lightPickProb(p, vec3f(0.), false, light, bounceTotal);
      let ls = sampleLight(p, light);
      if (ls.w > 0.) {
        var weight = 1.;
        if (equiangular) {
          let scatterPdf = fogScatterPdf(local, exp(-densities * fogDist)) * pick;
          let eqPdf = lightPickProb(o, d, true, light, rayTotal) * equiangularPdf(o, d, fogEnd, light, fogDist);
          weight = powerHeuristic(scatterPdf, eqPdf);
        }
        let ph = phase(d, ls.xyz);
        if (params.sampling == 0u) { weight *= powerHeuristic(pick / ls.w, ph.w); }
        let c = through * emitted(light, ls.xyz) * (ph.rgb * weight * ls.w / pick);
        castShadow(p, ls, light, c);
      }
    }

    // Indirect light: scatter in a random direction. Correct each channel for
    // its own mixture of molecular and aerosol scattering.
    // Caustics: light that reached here through glass or off mirrors
    if (HAS_PHOTONS && params.pairCount > 0u && gathers < params.gathers) {
      gathers++;
      // In glass, light is squeezed into a narrower cone of directions,
      // so it's index^2 times as bright there, as the photons find. Paths
      // from the camera skip that factor going in and coming back out,
      // since it cancels, but this one doesn't come back out.
      var squeeze = 1.;
      if (inside >= 0) {
        var index = objects[u32(inside)].surface.x;
        if (wavelength > 0.) { index = glassIndex(u32(inside), wavelength); }
        squeeze = 1. / (index * index);
      }
      var gathered = tint * through * squeeze * gatherVolumePhotons(p, d, local, causticState == 0u);
      gathered *= select(indirectScale(gathered), 1., seenByCamera);
      color += gathered;
      photonLight += gathered;
      causticState = 1u;
      glossyShare = vec3f(0.);
    } else {
      causticState = 3u;
    }

    let next = samplePhase(d);
    let scatterPhase = phase(d, next);
    bouncePdf = scatterPhase.w;
    through *= scatterPhase.rgb / bouncePdf;
    passed = 0.;
    seenByCamera = false;
    guided = true;
    o = p;
    d = next;
    return true;
  }

  if (hit < 0) { return false; }
  let s = u32(hit);
  let shape = objects[s];
  let sColor = shape.colorMaterial.rgb;
  let material = i32(shape.colorMaterial.w);

  if (material == LIGHT) {
    // The photons brought the paint's share of this light already
    if (causticState == 2u && all(glossyShare == vec3f(0.))) { return false; }
    var w = 1.;
    if (bouncePdf > 0.) { w = bounceLightWeight(o - d * passed, d, end + passed, bouncePdf, s, bounceTotal); }
    var e = emitted(s, d) * w * through;
    if (causticState == 2u) { e *= glossyShare; }
    // Accumulate radiance before any lens or display transform.
    color += tint * e * select(indirectScale(e), 1., seenByCamera);
    return false; // lights don't reflect anything
  }

  // Russian roulette: after a few bounces, end the path at random, by how
  // much of its light it has lost, and boost the survivors to make up for
  // the ones that ended. Paths that have lost none, through clear glass,
  // go on: ending them at a fixed rate left the light that crosses
  // hundreds of a glass sponge's walls to the few paths that survived
  // that long, thousands of times too bright, so it came in rare flashes
  // and the sponge looked dark until then.
  if (depth >= 5) {
    let q = min(1., peak(through));
    if (rand() >= q) { return false; }
    through /= q;
  }

  var p = o + d * end;
  // How far rays leaving here start off the surface
  let lift = surfaceLift(shape, p);
  var n = shape.normalShape.xyz;
  // The real surface's normal, which decides which side light is on.
  // Teapots' triangles are flat, but n is the curved patches' they were
  // cut from, for shading.
  var facet = n;
  if (i32(shape.normalShape.w) == SPHERE) {
    n = normalize(p - shape.centerRadius.xyz);
    facet = n;
  } else if (HAS_TEAPOTS && i32(shape.normalShape.w) == TEAPOT) {
    n = teapotNormal(shape, tri, bary, true);
    facet = teapotNormal(shape, tri, bary, false);
  } else if (HAS_DIAMONDS && i32(shape.normalShape.w) == DIAMOND) {
    n = diamondNormal(shape, tri);
    facet = n;
  } else if (isField(shape)) {
    n = fieldNormal;
    facet = n;
  }
  // Normals facing the side the ray came from
  let into = dot(facet, d) < 0.;
  var nl = select(-facet, facet, into);
  let smoothNl = select(-n, n, into);

  if (!isSmooth(s)) {
    var surf = surfaceAt(s,p,smoothNl,-d,depth);
    if (guideHit && seenByCamera) {
      guideAlbedo = surf.color;
      guideNormal = surf.normal;
    }
    // Replace a fraction of the local response; never add a glow.
    // Preserve the first-hit guides. At the remote exit use a diffuse
    // lobe for both direct light and the continuation, without a coat.
    if (params.translucency > 0. && isPlanet(shape) && material == DIFFUSE &&
        into && lift < shape.centerRadius.w*0.00055 && rand() < 0.45*params.translucency) {
      let exitPoint = mineralWalk(shape,p,nl,lift);
      if (exitPoint.w > lift) {
        p = exitPoint.xyz;
        nl = distanceNormal(shape,p);
        surf.normal = nl;
        surf.coatNormal = nl;
        surf.coverage = 0.;
        let optical = exitPoint.w / (shape.centerRadius.w*0.002);
        surf.color = sqrt(surf.color)*exp(-(1.-surf.color)*optical);
      }
    }
    let ns = surf.normal;
    var bsdf: vec3f;
    // Which light to aim at, and whether to bounce off the glossy coat
    let choices = rand2();

    // Caustics: light that reached here through glass or off mirrors
    if (HAS_PHOTONS && params.pairCount > 0u && gathers < params.gathers) {
      gathers++;
      var gathered = tint * through * gatherPhotons(s, p, surf, nl, -d, causticState == 0u);
      gathered *= select(indirectScale(gathered), 1., seenByCamera);
      color += gathered;
      photonLight += gathered;
      causticState = 1u;
    } else {
      causticState = 3u;
    }

    // Direct light: aim a ray at a light rather than waiting for a random
    // bounce to stumble into one.
    if (params.sampling != 2u && params.lightCount > 0u) {
      bounceTotal = lightGuessTotal(p, vec3f(0.), false);
      let light = pickLight(p, vec3f(0.), false, choices.x, bounceTotal);
      let pick = lightPickProb(p, vec3f(0.), false, light, bounceTotal);
      let ls = sampleLight(p, light);
      let l = ls.xyz;
      let cosSurface = dot(l, ns);
      // Only counts if the light is in front of this surface, and nothing
      // is in the way
      if (ls.w > 0. && cosSurface > 0. && dot(l, nl) > 0.) {
        // radiance * BSDF * cos(theta) / pdf, where the pdf is the chance
        // of picking this light over the cone's solid angle
        let pdf = evalSurface(s, surf, -d, l, &bsdf);
        var weight = 1.;
        if (params.sampling == 0u) { weight = powerHeuristic(pick / ls.w, pdf); }
        let c = through * emitted(light, l) * bsdf * (weight * cosSurface * ls.w / pick);
        castShadow(p + nl * lift, ls, light, c);
      }
    }

    // Indirect light: bounce in a random direction. If this hits a light,
    // bounceLightWeight keeps it from being double counted with the above.
    let next = sampleSurface(s, surf, -d, choices.y);
    let cosTheta = dot(next, ns);
    // A glossy lobe, or a bump, pointed it into the surface
    if (cosTheta <= 0. || dot(next, nl) <= 0.) { return false; }
    bouncePdf = evalSurface(s, surf, -d, next, &bsdf);
    passed = 0.;
    // Far out in a tight lobe, the density underflows to 0, and 0 / 0
    // would be NaN. A direction that's never picked carries no light.
    if (bouncePdf <= 0.) { return false; }
    if (causticState == 1u) {
      glossyShare = select((bsdf - evalPaint) / max(bsdf, vec3f(1e-30)), vec3f(0.), photonsGloss(s));
    }
    through *= bsdf * cosTheta / bouncePdf;
    seenByCamera = false;
    d = next;
  } else if (seesThrough(s) && rand() >= paneReflectance(s, d)) {
    // Straight through a flat pane, tinted by its color, just as shadow rays
    // go (finishShadow), so it's not a caustic, nor a new bounce: a
    // light found beyond is weighed as if seen from the last one
    through *= sColor;
    passed += end;
  } else {
    bouncePdf = 0.;
    if (causticState == 1u) { causticState = 2u; }
    // A smudge is a thin greasy film. Most light still reflects or
    // refracts sharply, but some scatters a little off course, so through
    // a smudge things look hazy, and bright ones have a soft glow. So
    // where it's smudged, some samples see the surface tilted at random,
    // mostly by a little. Later bounces skip it, like bumps: the haze is
    // too faint to see in a reflection of a reflection, and it's slow.
    // The smudge is only worked out when the random number is low enough
    // that it could be, since smudge() <= detail.
    var sn = scratchedNormal(s,p,n);
    let frosted = material == GLASS && shape.surface.y > 0. && !isPlate(s);
    let hazy = rand();
    if (frosted) {
      // Frosted glass is rough like brushed metal: tiny facets tilted by
      // the GGX distribution, picked as the path sees them. Each reflects
      // and refracts sharply, and light that a facet sends back into the
      // surface, or out the side it came in, would meet another facet and
      // carry on, so it's sent across, as for smudges below. So frosted
      // glass loses no light.
      let facetNl = sampleVisibleNormal(select(-sn,sn,into), -d, roughness(s), rand2());
      sn = select(-facetNl, facetNl, into);
      // Lights seen through it are blurred, like their reflections in
      // rough metal, not seen by the camera
      seenByCamera = false;
    } else if (i32(shape.normalShape.w) != DIAMOND && depth < 3 && hazy < SMUDGE_HAZE * params.detail && hazy < SMUDGE_HAZE * smudge(p)) {
      sn = directionAround(sn, pow(rand(), 1. / (SMUDGE_SHININESS + 1.)), 2. * PI * rand());
    }
    var slope = vec3f(0.);
    if (isPane(s) && shape.surface.y > 0.) {
      slope = paneSlope(s, p);
      sn = normalize(n - slope);
    }
    let snl = select(-sn, sn, into);
    var next = reflect(d, sn);
    var reflected = true;
    // Mirrors reflect their color, whiter toward grazing angles. Glass
    // doesn't tint its reflections; it colors light inside it, by
    // glassTransmittance.
    if (material == MIRROR) { through *= fresnelMetal(sColor, -dot(d, snl)); }

    // Flat panes that get here reflect. Wavy ones reflect off their
    // ripples, or go through, bent by them.
    if (isPane(s)) {
      let reflectance = paneReflectance(s, d);
      if (shape.surface.y > 0. && rand() >= reflectance) {
        next = normalize(d - (shape.surface.x - 1.) * slope);
        reflected = false;
        through *= sColor;
      }
    }
    if (material == GLASS && !isPlate(s)) {
      var index = shape.surface.x;
      if (wavelength > 0.) { index = glassIndex(s, wavelength); }
      let t = refract(d, snl, select(index, 1. / index, into));
      // Otherwise total internal reflection: keep the mirror direction
      if (any(t != vec3f(0.))) {
        // Fresnel: how much reflects vs refracts
        let reflectance = fresnelDielectric(-dot(d, snl), select(1. / index, index, into));
        // Pick one at random, by how much of the light does each, so the
        // path's weight stays the same. Reflecting more often than that,
        // and weighting for it, made each refraction brighten the path
        // and each reflection dim it, which over the hundreds of walls of
        // a glass sponge, like roulette above, left the light to paths
        // too rare to be picked.
        if (rand() >= reflectance) {
          next = t;
          reflected = false;
          // Now inside the ball or teapot, or back out
          inside = select(-1, i32(s), into);
          // Dispersion: the first time the path refracts, it picks a
          // wavelength to follow, and bends by that wavelength's index
          // instead. Reflection doesn't depend on wavelength (much), so
          // paths that only reflect skip this, and the noise it adds.
          if (wavelength == 0. && params.dispersion > 0.) {
            wavelength = mix(MIN_WAVELENGTH, MAX_WAVELENGTH, rand());
            tint = wavelengthColor(wavelength);
            let i = glassIndex(s, wavelength);
            let bent = refract(d, snl, select(i, 1. / i, into));
            // Rarely, a wavelength that bends more reflects entirely
            // where yellow wouldn't
            next = select(reflect(d, sn), bent, any(bent != vec3f(0.)));
            reflected = all(bent == vec3f(0.));
          }
        }
      }
    }
    // At grazing angles, a smudge can tilt the surface enough to send a
    // reflection into it, or a refraction back out. Flip it back across.
    if ((dot(next, nl) > 0.) != reflected) { next -= 2. * dot(next, nl) * nl; }
    d = next;
  }
  // Start the next ray a hair off the surface, on the side it's leaving
  // toward. From p itself, rounding can put it just inside a sphere, where
  // a grazing ray hits the sphere again from the inside and gets trapped,
  // leaving dark specks along the edges of mirror and glass balls.
  o = p + nl * select(-lift, lift, dot(d, nl) > 0.);
  return true;
}

/**
 * Traces the path's next ray, or a few steps of it, then its shadow rays.
 * True once the path has ended and they're done.
 */
fn advancePath() -> bool {
  if (!PAUSES || !onItsWay) {
    // In 32-bit floats, each new direction built from the last one is a bit
    // off unit length, and that compounds over bounces. Even 0.3% too long
    // makes a glossy lobe like cos ^ 2000 overflow to infinity.
    d = normalize(d);
    startRay(o, d);
  }
  loop {
    onItsWay = !advanceRay();
    if (PAUSES || !onItsWay) { break; }
  }
  if (onItsWay) { return false; }
  if (PAUSES && shadowCount > 0u) {
    finishShadow();
  } else {
    depth++;
    alive = bounce() && depth < MAX_BOUNCES;
  }
  if (PAUSES && shadowCount > 0u) {
    startShadow();
    onItsWay = true;
    return false;
  }
  return !alive;
}

/** Starts the next sample's path, from a random spot in pixel id */
fn startSample(id: vec2u) {
  let size = vec2f(f32(params.width), f32(params.height));
  dimension = 0u;
  // Sample the pixel reconstruction filter. y = 0 is the top row.
  var jitter = rand2();
  // Importance sample a separable tent in Final, so subpixel highlights
  // reconstruct across pixel boundaries without clipping their energy.
  if (params.tent != 0u) {
    let u = 2.*jitter-1.;
    jitter = 0.5+sign(u)*(1.-sqrt(1.-abs(u)));
  }
  let screen = vec2f((f32(id.x) + jitter.x) / size.x - 0.5, 0.5 - (f32(id.y) + jitter.y) / size.y);
  // Through the pixel, 1 unit in front of the camera
  let ahead = params.camForward + params.camRight * screen.x + params.camUp * screen.y;
  var start = params.camPos;
  var toward = ahead;
  if (params.lensRadius > 0.) {
    // Start from a random point on the lens, aimed at where the pinhole
    // ray crosses the plane in focus
    let u = rand2();
    let r = sqrt(u.x) * params.lensRadius;
    let angle = 2. * PI * u.y;
    let offset = (normalize(params.camRight) * cos(angle) + normalize(params.camUp) * sin(angle)) * r;
    start += offset;
    toward = ahead * params.focusDistance - offset;
  }
  photonLight = vec3f(0.);
  // Until it hits something, it's looking at empty space, far away
  guided = false;
  guideAlbedo = vec3f(0.);
  guideNormal = -normalize(toward);
  guideDepth = 1e6;
  startPath(start, toward);
}

@compute @workgroup_size(TILE, TILE)
fn main(@builtin(global_invocation_id) localId: vec3u) {
  let id = localId + vec3u(0u,params.rowOffset,0u);
  if (id.x >= params.width || id.y >= params.height) { return; }
  // Adaptive sampling: skip tiles that are already smooth enough
  if (tiles[tileIndex(id.xy)] == 0u) { return; }
  seed = pcg(id.x + pcg(id.y + pcg(params.seed)));
  pixelSeed = pcg(id.x + pcg(id.y));
  let index = id.y * params.width + id.x;
  var prev = vec4f(0.);
  var prevSq = vec4f(0.);
  var prevPhotons = vec4f(0.);
  var prevAlbedo = vec4f(0.);
  var prevNormalDepth = vec4f(0.);
  if (params.frame > 0u) {
    prev = sums[index];
    prevSq = moments[2u * index];
    prevPhotons = moments[2u * index + 1u];
    prevAlbedo = albedoSums[index];
    prevNormalDepth = normalDepthSums[index];
  }
  var albedoSum = vec3f(0.);
  var normalDepthSum = vec4f(0.);

  var sum = vec3f(0.);
  var sqSum = vec3f(0.);
  var photonSum = vec3f(0.);
  var brightest = prevPhotons.rgb;
  sampleIndex = u32(prev.w);
  startSample(id.xy);
  // Paths vary from one bounce to hundreds, and so do the steps their rays
  // take toward a Mandelbulb, and the GPU runs pixels in groups that wait
  // for each other. So there, all in this one loop, each pixel moves on to
  // its next ray, bounce or sample as soon as it can. With a loop for each,
  // one inside the last, 9 in 10 pixels were idle, waiting for their group's
  // longest path or ray. (A continue in here would bring that back, as
  // compilers turn it into a loop within the loop.) Where rays are quick,
  // staying in step is faster, so paths go straight through.
  var left = params.samplesPerFrame;
  while (left > 0u) {
    var ended = advancePath();
    while (!PAUSES && !ended) { ended = advancePath(); }
    if (ended) {
      let c = color;
      albedoSum += guideAlbedo;
      normalDepthSum += vec4f(guideNormal, min(guideDepth, 1e6));
      // Rarely, rounding makes a sample NaN (in glass, somewhere), which would
      // stick in the sum forever, and the lens glow would spread it into a
      // big black square. NaN fails every comparison, so this drops it.
      if (all(abs(c) < vec3f(1e30))) {
        if (brightness(c) > brightness(brightest)) { brightest = c; }
        sum += c;
        sqSum += c * c;
        photonSum += photonLight;
      }
      left--;
      sampleIndex++;
      startSample(id.xy);
    }
  }
  let photonFrame = brightness(photonSum / f32(params.samplesPerFrame));
  sums[index] = prev + vec4f(sum, f32(params.samplesPerFrame));
  moments[2u * index] = prevSq + vec4f(sqSum, photonFrame * photonFrame);
  moments[2u * index + 1u] = vec4f(brightest, prevPhotons.w + photonFrame);
  albedoSums[index] = vec4f(prevAlbedo.rgb + albedoSum, select(-1., f32(firstHit), firstHit != NONE));
  normalDepthSums[index] = prevNormalDepth + normalDepthSum;
}
`;
