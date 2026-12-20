import {finishes} from '../finishes.js';

// One evaluation per hit. Lighting, sampling and photon gathering must use
// the same roughness and tangent frame, even on an indirect bounce.
export const finishShader = /* wgsl */ `
${finishes.map(({name}, i) => `const FINISH_${name.toUpperCase()} = ${i}u;`).join('\n')}

// Shallow grooves on polished glass. The same tilt bends photons and
// camera rays. Each groove fades in and out along its length.
fn scratchedNormal(s: u32, p: vec3f, n: vec3f) -> vec3f {
  let obj = objects[s];
  if (u32(obj.finish.x) != FINISH_SCRATCHED || params.detail == 0.) { return n; }
  let q = (p-obj.centerRadius.xyz)/max(params.detailScale*obj.finish.y,1e-5);
  var tilt = vec3f(0.);
  for (var i=0; i<3; i++) {
    let angle = 2.4*f32(i)+0.7;
    let across = vec3f(cos(angle),sin(angle),0.3);
    let along = vec3f(-sin(angle),cos(angle),0.);
    let x = dot(q,across);
    let segment = noise(vec3f(floor(x),dot(q,along)*0.13,q.z*0.14)).x;
    let dx = fract(x)-0.5;
    tilt += across * smoothstep(0.27,0.51,segment)*sign(dx)*(1.-smoothstep(0.,0.046,abs(dx)));
  }
  return normalize(n-0.12*params.detail*(tilt-n*dot(tilt,n)));
}

struct Surface {
  color: vec3f,
  normal: vec3f,
  coatNormal: vec3f,
  alpha: f32,
  tangent: vec3f,
  stretch: f32,
  sheen: f32,
  coverage: f32,
  skyAxis: vec3f,
  skyWeight: f32,
}

/**
 * A Mandelbulb's own colors at p, where its normal is n: its orbit traps
 * (bulbTrap) through a palette, the object's color tinting it, and like
 * terrain, paler where it faces away from its center, as dust settles on
 * flats, and darker deep down, so ground reads as ground. Pattern scale
 * spreads the palette over more or fewer bands.
 */
fn fractalColor(obj: Shape, p: vec3f, n: vec3f) -> vec3f {
  let q = ownSpace(p, vec3f(0.), obj)[0];
  _ = boundedDistance(q, obj);
  let trap = bulbTrap;
  let t = obj.finish.y * (0.9 * sqrt(trap.w) + 0.6 * trap.y + 0.7 * trap.x);
  let palette = vec3f(0.55, 0.47, 0.42) + vec3f(0.35, 0.32, 0.32) * cos(2. * PI * (t + vec3f(0., 0.18, 0.4)));
  var color = palette * obj.colorMaterial.rgb;
  let up = dot(n, normalize(p - obj.centerRadius.xyz));
  color = mix(color, vec3f(0.85, 0.8, 0.72) * peak(obj.colorMaterial.rgb), 0.6 * smoothstep(0.5, 0.95, up));
  color *= mix(0.45, 1., smoothstep(0.45, 0.75, length(q)));
  return min(color, vec3f(0.95));
}

fn surfaceAt(s: u32, p: vec3f, n: vec3f, v: vec3f, depth: i32) -> Surface {
  let obj = objects[s];
  let kind = u32(obj.finish.x);
  var surf = Surface(obj.colorMaterial.rgb, n, n, roughness(s), perpendicular(n), 1., 0., obj.surface.x, n, 0.);
  let planet = isPlanet(obj);
  if (planet && params.fogDensity > 0. && i32(obj.colorMaterial.w) == DIFFUSE) {
    // Tangent-facing walls have the most to gain from sampling skylight.
    surf.skyAxis = normalize(p - obj.centerRadius.xyz);
    surf.skyWeight = 0.32 * (1. - abs(dot(n, surf.skyAxis)));
  }
  // Mandelbulbs' colors are their shape's, not surface detail, so they
  // don't need it
  if (kind == FINISH_FRACTAL) {
    if (i32(obj.normalShape.w) == MANDELBULB) {
      surf.color = fractalColor(obj, p, n);
      if (planet && params.minerals > 0.) {
        // Read the orbit left by fractalColor. Pale, matte outcrops
        // alternate with polished seams along the folded coordinate planes.
        let seam = 1. - smoothstep(0.012,0.16,min(bulbTrap.x,bulbTrap.z));
        let exposed = smoothstep(0.2,0.95,dot(n,normalize(p-obj.centerRadius.xyz)));
        let dust = params.minerals * (1.-seam) * (0.35+0.65*exposed);
        surf.alpha = mix(surf.alpha, min(1.,surf.alpha+0.23), dust);
        surf.coverage *= 1.-0.55*dust;
        surf.color = mix(surf.color, sqrt(surf.color), 0.15*dust);
      }
    }
    return surf;
  }
  if (params.detail <= 0.) { return surf; }
  if (kind == FINISH_PLAIN) {
    if (depth < 2 && i32(obj.colorMaterial.w) == DIFFUSE) { surf.normal = bumpNormal(n,p); }
    return surf;
  }
  // Object space keeps grain attached to moving objects. Plate x runs
  // across a board, z down its length, y through its thickness.
  var axes = mat3x3f(vec3f(1,0,0),vec3f(0,1,0),vec3f(0,0,1));
  if (isPlate(s)) {
    axes = mat3x3f(obj.uHalf.xyz,obj.normalShape.xyz,obj.vHalf.xyz);
  } else if (i32(obj.normalShape.w) != SPHERE) {
    axes = mat3x3f(obj.uHalf.xyz,obj.vHalf.xyz,obj.normalShape.xyz);
  }
  let size = max(1e-5,params.detailScale * obj.finish.y);
  let q = transpose(axes)*(p-obj.centerRadius.xyz)/size;
  let amount = params.detail;
  var slope = vec3f(0.);
  var shade = 1.;
  var rough = 1.;
  var coatRelief = 0.3;
  if (kind == FINISH_OAK || kind == FINISH_WALNUT) {
    let oak = kind == FINISH_OAK;
    // Saw through warped concentric growth rings, off the tree's axis.
    let offset = f32(pcg(u32(obj.finish.z)) >> 16u) / 65536.;
    let wood = q + vec3f(27.*offset, 11.+18.*offset, 65.*offset);
    let warp = noise(wood * vec3f(0.055,0.055,0.018));
    let radius = length(wood.xy + vec2f(3.3*warp.x, 0.055*wood.z));
    let rings = radius * select(0.55,0.39,oak) + 0.23*noise(wood*vec3f(0.45,0.45,0.07)).x;
    let late = smoothstep(0.28,0.96,sin(2.*PI*rings));
    let fiber = noise(wood*vec3f(3.2,3.2,0.17)+warp.x*1.8);
    let pore = smoothstep(0.18,0.65,fiber.x);
    shade = 1.13 - 0.4*late + 0.51*warp.x + 0.16*fiber.x - select(0.22,0.46,oak)*pore;
    rough = 0.88 + 0.36*late + 0.75*pore + 0.23*warp.x;
    slope = fiber.yzw * vec3f(0.021,0.021,0.003) * (0.5+pore) + vec3f(0.02*cos(2.*PI*rings),0.,0.);
    surf.color *= vec3f(1.,1.+0.11*(shade-1.),1.+0.21*(shade-1.));
  } else if (kind == FINISH_PLASTER || kind == FINISH_CONCRETE) {
    let stone = kind == FINISH_CONCRETE;
    let clouds = fbm(q*0.052,4);
    let grit = noise(q*2.4);
    let pits = smoothstep(0.42,0.72,grit.x);
    shade = 1.+select(0.25,0.56,stone)*clouds + 0.09*grit.x - 0.38*pits;
    rough = 1. + clouds*0.75 + pits;
    slope = 0.043*noise(q*0.57).yzw + (0.04+0.09*pits)*grit.yzw;
    coatRelief = 0.19;
  } else if (kind == FINISH_MARBLE) {
    // Broken mineral seams along two differently folded strata.
    let cloud = fbm(q*0.022+12.5,4);
    let fold = fbm(q*0.054,5);
    let strata = noise(q*vec3f(0.027,0.031,0.013)+cloud*0.38).x;
    let vein = abs(strata + 0.21*fold + 0.025*noise(q*0.83).x);
    let branch = abs(strata-0.22*cloud+0.15*fold);
    let seam = (1.-smoothstep(0.001,0.018,vein))*smoothstep(-0.28,0.15,cloud);
    let fine = (1.-smoothstep(0.,0.008,branch))*smoothstep(-0.1,0.24,fold);
    shade = 0.99+0.14*cloud-0.42*seam-0.22*fine-0.16*(1.-smoothstep(0.,0.095,vein));
    rough = 0.92+0.55*seam;
    slope = noise(q*1.5).yzw * 0.004;
  } else if (kind == FINISH_LINEN) {
    // Two crossing threads alternate which is on top each half-period.
    let phase = q.xz*6.8 + 0.32*noise(q*0.44).x;
    let waves = sin(phase);
    let high = waves.x*waves.y;
    shade = 0.96 + 0.13*high + 0.12*fbm(q*0.27,3);
    slope = 0.14*vec3f(cos(phase.x)*waves.y,0.,cos(phase.y)*waves.x);
    surf.sheen = 0.08;
  } else if (kind == FINISH_LEATHER) {
    let grain = noise(q*2.1+fbm(q*0.53,3));
    let crease = 1.-smoothstep(0.,0.13,abs(grain.x));
    shade = 1.02+0.29*fbm(q*0.22,3)-0.31*crease;
    rough = 0.86+0.48*crease;
    slope = 0.09*grain.yzw*sign(grain.x);
    coatRelief = 0.6;
  } else if (kind == FINISH_PORCELAIN) {
    let glaze = noise(q*0.85);
    shade = 1.+0.035*glaze.x;
    rough = 1.+0.21*glaze.x;
    slope = 0.006*glaze.yzw;
    coatRelief = 0.75;
  } else if (kind == FINISH_VELVET) {
    let nap = noise(q*vec3f(1.2,1.2,3.));
    shade = 0.85 + 0.34*nap.x + 0.2*fbm(q*0.14,3);
    slope = 0.07*nap.yzw;
    surf.sheen = 0.38;
  } else if (kind == FINISH_BRUSHED) {
    let scratches = noise(q*vec3f(0.15,5.,5.));
    shade = 0.97+0.09*scratches.x;
    rough = 1.+0.47*scratches.x;
    slope = scratches.yzw*vec3f(0.,0.013,0.013);
    coatRelief = 1.;
    surf.stretch = 1.+1.6*min(amount,1.);
  }
  surf.color = clamp(surf.color*(1.+amount*(shade-1.)),vec3f(0.),vec3f(1.));
  surf.alpha = clamp(surf.alpha*(1.+amount*(rough-1.)),MIN_ROUGHNESS,1.);
  let worldSlope = axes*slope*amount;
  let tilt = worldSlope - n*dot(n,worldSlope);
  let bumped = normalize(n-tilt);
  if (dot(bumped,v)>0.) {
    surf.normal = bumped;
    surf.coatNormal = normalize(n-coatRelief*tilt);
  }
  let t = axes[0]-surf.coatNormal*dot(axes[0],surf.coatNormal);
  if (dot(t,t)>1e-6) { surf.tangent = normalize(t); }
  else { surf.tangent = perpendicular(surf.coatNormal); }
  return surf;
}
`;
