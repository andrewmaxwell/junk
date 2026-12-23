export const environment = /* wgsl */ `
// The infinite light occupies slot zero when an HDR table is present.
fn isEnvironment(light: u32) -> bool {
  return HAS_ENVIRONMENT && params.envWidth > 0u && light == 0u;
}

fn envUV(d: vec3f) -> vec2f {
  let azimuth = atan2(d.z, d.x) - params.envRotation;
  return vec2f(fract(0.5 + azimuth / (2. * PI)), acos(clamp(d.y,-1.,1.)) / PI)
    * vec2f(f32(params.envWidth), f32(params.envHeight));
}

fn environmentColor(d: vec3f) -> vec3f {
  let w = params.envWidth;
  let p = envUV(d) - 0.5;
  let x = u32(i32(floor(p.x)) + i32(w)) % w;
  let x1 = (x + 1u) % w;
  let y = clamp(p.y,0.,f32(params.envHeight - 1u));
  let i = w * u32(y);
  let j = w * min(u32(y)+1u,params.envHeight-1u);
  return mix(mix(tables[i+x].rgb,tables[i+x1].rgb,fract(p.x)),
             mix(tables[j+x].rgb,tables[j+x1].rgb,fract(p.x)),fract(y));
}

fn interval(base: u32, i: u32) -> vec2f {
  var lo = 0.;
  if (i > 0u) { lo = tables[base+i-1u].w; }
  return vec2f(lo,tables[base+i].w-lo);
}

// Invert the CDF and recycle the fractional rank for jitter inside the bin.
fn invertCDF(base: u32, count: u32, value: f32) -> vec3f {
  let u = min(value,0.99999994);
  var lo = 0u;
  var hi = count - 1u;
  while (lo < hi) {
    let mid = (lo + hi) / 2u;
    if (tables[base+mid].w <= u) { lo = mid+1u; } else { hi = mid; }
  }
  let bin = interval(base,lo);
  return vec3f(f32(lo),(u-bin.x)/bin.y,bin.y);
}

fn rowCosines(y: f32) -> vec2f {
  return cos(vec2f(y,y+1.) * (PI / f32(params.envHeight)));
}

fn envPdf(d: vec3f) -> f32 {
  let w = params.envWidth;
  let uv = envUV(d);
  let y = min(u32(uv.y),params.envHeight-1u);
  let c = rowCosines(f32(y));
  return interval(w*params.envHeight,y).y * interval(w*y,u32(uv.x)%w).y
    * f32(w) / (2.*PI*(c.x-c.y));
}

fn sampleEnvironment(u: vec2f) -> vec4f {
  let w = params.envWidth;
  let y = invertCDF(w*params.envHeight,params.envHeight,u.y);
  let x = invertCDF(u32(y.x)*w,w,u.x);
  let phi = ((x.x+x.y)/f32(w)-0.5)*2.*PI + params.envRotation;
  let c = rowCosines(y.x);
  let up = mix(c.x,c.y,y.y);
  let r = sqrt(max(0.,1.-up*up));
  return vec4f(r*cos(phi),up,r*sin(phi),2.*PI*(c.x-c.y)/(f32(w)*x.z*y.z));
}
`;
