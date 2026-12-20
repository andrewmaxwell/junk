// Fog, for the trace shader: how far light goes before scattering, which
// way it scatters, and equiangular sampling of the glow around lights.

export const fog = /* wgsl */ `
/** Fraction of light that fog scatters rather than absorbs */
const FOG_ALBEDO = 0.9;


/**
 * The fraction of light that the medium in glass object inside (or with -1,
 * the fog) scatters rather than absorbs: glass's haze absorbs none, since
 * its color does that
 */
fn mediumAlbedo(inside: i32) -> f32 {
  return select(FOG_ALBEDO, 1., inside >= 0);
}

// Green-channel aerosol share. Molecular scattering follows wavelength^-4.
// Aerosols have nearly neutral extinction and a narrow forward lobe.
const AEROSOL_G = 0.76;
fn aerosolShare() -> f32 {
  return clamp(params.fogForward, 0., 0.85);
}

fn extinctionSpectrum() -> vec3f {
  let molecular = pow(vec3f(550. / 610., 1., 550. / 465.), vec3f(4. * params.fogBlue));
  if (params.atmosphere.w <= 0.) { return molecular; }
  return mix(molecular, vec3f(1.), aerosolShare());
}

fn fogDensities() -> vec3f {
  return params.fogDensity * extinctionSpectrum();
}

fn hg(mu: f32, g: f32) -> f32 {
  let denom = max(1. + g*g - 2.*g*mu, 1e-6);
  return (1.-g*g) / (4.*PI*denom*sqrt(denom));
}

// RGB scattering per steradian, plus the actual directional proposal in w.
// A single direction carries all three wavelengths, with different weights.
fn phase(a: vec3f, b: vec3f) -> vec4f {
  let mu = clamp(dot(a,b),-1.,1.);
  if (params.atmosphere.w <= 0.) { return vec4f(hg(mu, params.fogForward)); }
  let rayleigh = 3.*(1.+mu*mu)/(16.*PI);
  let mie = hg(mu, AEROSOL_G);
  let share = aerosolShare();
  let rgb = mix(vec3f(rayleigh),vec3f(mie),vec3f(share)/extinctionSpectrum());
  return vec4f(rgb, mix(rayleigh,mie,share));
}

/**
 * The density of what light is passing through, in each channel: the haze
 * in glass object inside, or with -1, the fog. Glass has no fog in it.
 */
fn mediumDensities(inside: i32) -> vec3f {
  if (inside >= 0) { return vec3f(objects[u32(inside)].surface.w); }
  return fogDensities();
}


/**
 * The probability density that a medium of these densities scatters a ray
 * at distance t, given the fraction of light that gets that far in each
 * channel: the distance is picked using one channel, at random (see
 * trace), so it's their average.
 */
fn fogScatterPdf(densities: vec3f, transmittance: vec3f) -> f32 {
  return dot(densities * transmittance, vec3f(1. / 3.));
}


/**
 * Uneven fog's density at p, as a multiple of fogDensities(): wisps, and an
 * atmosphere's thinning with height
 */
fn fogWisp(p: vec3f) -> f32 {
  return wisps(p) * atmosphereAt(p);
}

/** Whether fog's density varies, so rays must step through it */
fn unevenFog() -> bool {
  return params.fogWisps > 0. || params.atmosphere.w > 0.;
}

/**
 * An atmosphere's density at p, as a multiple of fogDensities(): 1 at its
 * base radius, e times thinner every scale height up, and thicker below,
 * up to ATMOSPHERE_DEEPEST, so haze pools in valleys without the steps
 * through it getting too many. 1 without one.
 */
const ATMOSPHERE_DEEPEST = 20.;
/** Scale heights above its base where it ends: e^-8 is 0.03% as thick */
const ATMOSPHERE_REACH = 8.;
fn atmosphereAt(p: vec3f) -> f32 {
  let a = params.atmosphere;
  if (a.w <= 0.) { return 1.; }
  return min(exp((params.atmosphereBase - length(p - a.xyz)) / a.w), ATMOSPHERE_DEEPEST);
}

/**
 * The part of the ray o + t d, from t = 0 to end, that fog can be in, and
 * the most its density gets there, as a multiple of fogDensities(): all of
 * it, without an atmosphere. With one, only inside its top, and densest
 * where the ray gets closest to its center, since it thins with height. A
 * ray stepping through it at that density wastes few steps, and none
 * outside it, where rays to the sun spend almost all their way.
 */
fn fogSpan(o: vec3f, d: vec3f, end: f32) -> vec3f {
  let a = params.atmosphere;
  if (a.w <= 0.) { return vec3f(0., end, 1.); }
  let c = a.xyz - o;
  let b = dot(c, d);
  let top = params.atmosphereBase + ATMOSPHERE_REACH * a.w;
  // From the distance between the center and the ray's closest point,
  // rather than b^2 - |c|^2, which loses precision from far away
  let miss = c - d * b;
  let det = top * top - dot(miss, miss);
  if (det <= 0.) { return vec3f(0.); }
  let t0 = max(b - sqrt(det), 0.);
  let t1 = min(b + sqrt(det), end);
  if (t1 <= t0) { return vec3f(0.); }
  return vec3f(t0, t1, atmosphereAt(o + d * clamp(b, t0, t1)));
}

/**
 * Wisps: noise over a few sizes makes them where fog is thicker and gaps
 * where it's nearly clear, averaging about 1, so the fog is about as bright
 * overall as even fog. 1 without them.
 */
const WISP_OCTAVES = 3;
/** How far the noise moves the density, at params.fogWisps 1 */
const WISP_CONTRAST = 3.;
fn wisps(p: vec3f) -> f32 {
  if (params.fogWisps <= 0.) { return 1.; }
  var n = 0.;
  var strength = 0.5;
  var q = p / params.fogWispSize;
  for (var i = 0; i < WISP_OCTAVES; i++) {
    n += strength * wispNoise(q);
    q = q * 2.03 + 17.1;
    strength *= 0.5;
  }
  return clamp(1. + WISP_CONTRAST * params.fogWisps * n, 0., wispMax());
}

/**
 * The most wisps can be. The noise rarely gets past half its range, so
 * the thickest spots are capped there: a lower ceiling means fewer steps
 * through the fog in fogTransmittance and trace.
 */
fn wispMax() -> f32 {
  return 1. + 0.5 * WISP_CONTRAST * params.fogWisps;
}

/** Gradient noise, as noise() in detail.js, without its gradient, which fog doesn't need */
fn wispNoise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6. - 15.) + 10.);
  var sum = 0.;
  for (var k = 0u; k < 8u; k++) {
    let corner = vec3f(vec3u(k, k >> 1u, k >> 2u) & vec3u(1u));
    let w = mix(1. - u, u, corner);
    sum += w.x * w.y * w.z * dot(latticeGradient(vec3i(i + corner)), f - corner);
  }
  return sum * 1.4;
}

/**
 * The fraction of light in each channel that gets through the fog from o
 * to o + d * dist. Exactly, for even fog. For uneven fog, an estimate that's
 * right on average (ratio tracking, from "Unbiased, Adaptive Stochastic
 * Sampling for Rendering Inhomogeneous Participating Media", Novák et al.):
 * steps as if the fog were everywhere as thick as it ever gets, each time
 * keeping the share that the fog actually there lets through.
 */
fn fogTransmittance(o: vec3f, d: vec3f, dist: f32) -> vec3f {
  let densities = fogDensities();
  if (!unevenFog()) { return exp(-densities * dist); }
  let span = fogSpan(o, d, dist);
  let majorant = peak(densities) * wispMax() * span.z;
  if (majorant <= 0.) { return vec3f(1.); }
  // Residual ratio tracking for smooth atmospheres. On every segment
  // the endpoint farther from the planet bounds the density from below.
  // Integrate that portion exactly, leaving less variance on shadow rays.
  if (params.atmosphere.w > 0. && params.fogWisps == 0.) {
    let width = (span.y-span.x)/8.;
    var prev = atmosphereAt(o+d*span.x);
    var integral = 0.;
    var residual = vec3f(1.);
    var t = span.x - log(1.-rand())/majorant;
    for (var k=1; k<=8; k++) {
      let stop = span.x + f32(k)*width;
      let current = atmosphereAt(o+d*stop);
      let lower = min(prev,current);
      integral += lower*width;
      prev = current;
      for (var j=0; j<256 && t<stop; j++) {
        let excess = max(0.,atmosphereAt(o+d*t)-lower);
        residual *= max(vec3f(0.),1.-densities*excess/majorant);
        t -= log(1.-rand())/majorant;
      }
      if (integral * min(densities.x,min(densities.y,densities.z)) > 80.) { return vec3f(0.); }
    }
    return exp(-densities*integral)*residual;
  }
  var t = span.x;
  var through = vec3f(1.);
  for (var i = 0; i < 256; i++) {
    t -= log(1. - rand()) / majorant;
    if (t >= span.y) { break; }
    through *= 1. - densities * fogWisp(o + d * t) / majorant;
  }
  return through;
}


/**
 * Where a ray through uneven fog scatters: dist (1e30 if it doesn't before
 * end), the fog's densities there, and what to multiply the throughput by.
 */
struct FogScatter {
  dist: f32,
  local: vec3f,
  weight: vec3f,
}

/**
 * Picks where a ray from o in direction d scatters in uneven fog, before end
 * (delta tracking, from "Monte Carlo Methods for Volumetric Light Transport
 * Simulation", Novák et al.): steps as if the fog were everywhere as thick
 * as it ever gets, and at each step, scatters with the chance that the fog
 * there would, or goes on. With blue fog, the channels' average decides,
 * and the weight corrects each channel for its own chance (spectral
 * tracking, Kutz et al.). Camera paths and photons both use it, so they
 * agree on where light scatters.
 */
fn sampleUnevenFog(o: vec3f, d: vec3f, end: f32) -> FogScatter {
  let densities = fogDensities();
  let span = fogSpan(o, d, end);
  let majorant = peak(densities) * wispMax() * span.z;
  var result = FogScatter(1e30, densities, vec3f(1.));
  if (majorant <= 0.) { return result; }
  var t = span.x;
  for (var i = 0; i < 256; i++) {
    t -= log(1. - rand()) / majorant;
    if (t >= span.y) { break; }
    let here = densities * fogWisp(o + d * t);
    let scatterProb = dot(here, vec3f(1. / 3.)) / majorant;
    if (rand() < scatterProb) {
      result.weight *= here / (majorant * scatterProb);
      result.dist = t;
      result.local = here;
      break;
    }
    result.weight *= (majorant - here) / (majorant * max(1. - scatterProb, 1e-30));
  }
  return result;
}


/** A random direction for light traveling in direction d to scatter in fog, picked in proportion to phase */
fn samplePhase(d: vec3f) -> vec3f {
  let u = rand2();
  var g = params.fogForward;
  if (params.atmosphere.w > 0.) {
    if (rand() >= aerosolShare()) {
      // Invert the Rayleigh CDF: mu^3 + 3 mu = 8u - 4.
      let mu = 2.*sinh(asinh(4.*u.x - 2.)/3.);
      return directionAround(d, clamp(mu,-1.,1.), 2.*PI*u.y);
    }
    g = AEROSOL_G;
  }
  var cosA = 1. - 2. * u.x;
  if (abs(g) > 1e-3) {
    let k = (1. - g * g) / (1. - g + 2. * g * u.x);
    cosA = (1. + g * g - k * k) / (2. * g);
  }
  return directionAround(d, clamp(cosA, -1., 1.), 2. * PI * u.y);
}


/**
 * For equiangular sampling along a ray toward a light: the angles from the
 * light to the ray's start and end (measured from the closest point), the
 * distance to that closest point, and how close it is
 */
fn equiangularAngles(o: vec3f, d: vec3f, tMax: f32, light: u32) -> vec4f {
  let c = objects[light].centerRadius.xyz - o;
  // Distance along the ray to the point closest to the light, and how close
  let along = dot(c, d);
  let gap = max(length(c - d * along), 1e-3);
  return vec4f(atan2(-along, gap), atan2(tMax - along, gap), along, gap);
}


/**
 * Equiangular sampling, from "Importance Sampling Techniques for Path
 * Tracing in Participating Media" (Kulla & Fajardo). Fog lit by a small
 * light is far brighter close to it, falling off with distance squared, so
 * picking scatter points by distance traveled finds that glow only rarely.
 * This picks a distance t along the ray o + t d, up to tMax, evenly by the
 * angle it's seen at from the light, which crowds them near the light in
 * proportion to that falloff. Returns t, and in y its probability density.
 */
fn sampleEquiangular(o: vec3f, d: vec3f, tMax: f32, light: u32, u: f32) -> vec2f {
  let a = equiangularAngles(o, d, tMax, light);
  let t = clamp(a.z + a.w * tan(mix(a.x, a.y, u)), 0., tMax);
  return vec2f(t, equiangularPdf(o, d, tMax, light, t));
}


/** The probability density that sampleEquiangular picks t */
fn equiangularPdf(o: vec3f, d: vec3f, tMax: f32, light: u32, t: f32) -> f32 {
  let a = equiangularAngles(o, d, tMax, light);
  let s = t - a.z;
  return a.w / ((a.y - a.x) * (a.w * a.w + s * s));
}
`;
