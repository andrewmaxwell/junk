import {DA, DB, MAP} from './chemistry.js';

// The flat view: Gray-Scott on a sheet that wraps around at the edges, run in WebGL2.

// CSS pixels per cell, so patterns are the same size on a phone and a monitor.
const CELL_PX = 2.5;

// Drift: how far F wanders along the dashed line (where the patterns are), and how far k
// wanders off it, at drift 1.
const DRIFT_F = 0.012;
const DRIFT_K = 0.0015;
// Simulation steps per unit of the drift and stirring fields' time, so they change slowly
// next to the patterns: one swirl takes tens of thousands of steps.
const FIELD_STEPS = 10000;
// How long trails take to fade and how long newborn B keeps its color, in steps.
const TRAIL_STEPS = 2500;
const YOUTH_STEPS = 5000;

const vertexShader = `#version 300 es
in vec2 pos;
void main() { gl_Position = vec4(pos, 0, 1); }`;

const header = `#version 300 es
precision highp float;
uniform highp sampler2D state;
uniform bool mapMode;
uniform vec4 mapRange; // kMin, kMax, fMin, fMax
out vec4 color;
ivec2 size() { return textureSize(state, 0); }
// The screen wraps around like a torus, except on the map, where F and k change across it,
// so its edges are walls instead.
vec4 at(ivec2 p) {
  ivec2 n = size();
  return texelFetch(state, mapMode ? clamp(p, ivec2(0), n - 1) : (p % n + n) % n, 0);
}
// F and k at a point on the map, given as a fraction of the way across
vec2 mapFK(vec2 f) { return vec2(mix(mapRange.z, mapRange.w, f.y), mix(mapRange.x, mapRange.y, f.x)); }
float hash(vec2 p, float seed) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }

uniform float time, drift; // time in units of FIELD_STEPS
uniform vec2 fk;
const float TAU = 6.28318531;
// A smooth field from -1 to 1 that slowly wanders and wraps around with the screen (u is the
// fraction of the way across). It's nested sines rather than hashed noise so main.js can compute
// the same thing for the card.
float wander(vec2 u, float t, vec4 c) {
  vec2 a = TAU * u;
  return 0.5 * (sin(a.x + c.x * t + 1.3 * sin(a.y + c.y * t)) + sin(a.y - c.z * t + 1.3 * sin(a.x - c.w * t + 1.0)));
}
// The saddle-node line, k = √F/2 - F
float lineK(float f) { return sqrt(f) / 2.0 - f; }
// F and k at u. With drift, F slides along the dashed line and k keeps its distance from it,
// plus a little, so each part of the screen sits in a slightly different, slowly changing regime.
vec2 fkAt(vec2 u) {
  if (mapMode) return mapFK(u);
  if (drift == 0.0) return fk;
  float f = clamp(fk.x + drift * ${DRIFT_F} * wander(u, time, vec4(0.7, 0.5, 0.6, 0.4)), 0.008, 0.08);
  return vec2(f, lineK(f) + fk.y - lineK(fk.x) + drift * ${DRIFT_K} * wander(u + 0.37, time, vec4(0.5, 0.8, 0.4, 0.7)));
}
`;

// x and y are A and B. z is a fading memory of B, for trails. w is when (in steps) B last
// appeared here, or -1 if it's absent, to color newborn B.
const stepShader = `${header}
uniform float da, db, clock;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 old = at(p);
  vec2 s = old.xy;
  // isotropic 9-point Laplacian, so spots come out round instead of square
  vec2 lap = (4.0 * (at(p + ivec2(1, 0)).xy + at(p - ivec2(1, 0)).xy + at(p + ivec2(0, 1)).xy + at(p - ivec2(0, 1)).xy)
    + at(p + ivec2(1, 1)).xy + at(p - ivec2(1, 1)).xy + at(p + ivec2(1, -1)).xy + at(p - ivec2(1, -1)).xy
    - 20.0 * s) / 6.0;
  vec2 f = fkAt(gl_FragCoord.xy / vec2(size()));
  float r = s.x * s.y * s.y;
  s = clamp(s + vec2(da * lap.x - r + f.x * (1.0 - s.x), db * lap.y + r - (f.x + f.y) * s.y), 0.0, 1.0);
  float birth = s.y > 0.1 ? (old.w < 0.0 ? clock : old.w) : s.y < 0.06 ? -1.0 : old.w;
  color = vec4(s, max(s.y, old.z - 0.4 / ${TRAIL_STEPS}.0), birth);
}`;

// Blobs of A = 1/2, B = 1/2, a little noisy, in a sea of pure A. (Pearson started from one
// 20-cell square with B = 1/4; blobs this small need more B, or at high F they fade away.) Blobs
// are scattered on a jittered grid, so any cell only checks the nine nearest. They're small and
// close together, because wide ones burn out in the middle and die, and few of them take too long
// to fill the screen.
// keep adds them to what's already there instead of starting over.
const SEED_SPACING = 26;
const seedShader = `${header}
const float spacing = ${SEED_SPACING}.0;
uniform float seed;
uniform bool keep;
void main() {
  vec2 p = gl_FragCoord.xy;
  vec4 s = keep ? at(ivec2(p)) : vec4(1, 0, 0, -1);
  vec2 cell = floor(p / spacing);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 c = cell + vec2(x, y);
      if (hash(c, seed) > 0.6) continue;
      vec2 center = (c + vec2(hash(c + 0.3, seed), hash(c + 0.7, seed))) * spacing;
      if (length(p - center) < mix(3.0, 6.0, hash(c + 0.5, seed)))
        s = vec4(0.5 + 0.04 * hash(p, seed), 0.5 + 0.04 * hash(p + 0.1, seed), s.z, -1);
    }
  color = s;
}`;

// Paints a capsule from a to b: seeds the reaction, or wipes back to pure A.
const brushShader = `${header}
uniform vec2 a, b;
uniform float radius, seed;
uniform bool erase;
void main() {
  vec2 p = gl_FragCoord.xy;
  vec4 s = at(ivec2(p));
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  if (length(p - a - t * ab) < radius)
    s = erase ? vec4(1, 0, s.z, -1) : vec4(0.5 + 0.1 * hash(p, seed), 0.5 + 0.1 * hash(p + 0.1, seed), s.z, -1);
  color = s;
}`;

// Tiles the old grid onto a new one when the window changes size, so patterns keep their size.
const copyShader = `${header}
void main() { color = at(ivec2(gl_FragCoord.xy)); }`;

// Stirring: carries everything along a slowly swirling flow, traced back one frame's worth of
// steps at a time (doing it every step would blur the pattern far more). The flow is the curl
// of a wandering stream function, so it neither piles chemicals up nor thins them out.
const advectShader = `${header}
uniform float amount; // cells moved per frame at the fastest
float psi(vec2 u) { return wander(u, time, vec4(0.3, 0.45, 0.35, 0.25)); }
void main() {
  vec2 p = gl_FragCoord.xy, n = vec2(size()), u = p / n;
  const float e = 0.002;
  vec2 g = vec2(psi(u + vec2(e, 0)) - psi(u - vec2(e, 0)), psi(u + vec2(0, e)) - psi(u - vec2(0, e))) / (2.0 * e);
  vec2 v = vec2(g.y / n.y, -g.x / n.x) * sqrt(n.x * n.y) / (2.0 * TAU);
  vec2 q = p - amount * v - 0.5;
  ivec2 i = ivec2(floor(q));
  vec2 t = q - floor(q);
  vec4 s = mix(mix(at(i), at(i + ivec2(1, 0)), t.x), mix(at(i + ivec2(0, 1)), at(i + ivec2(1, 1)), t.x), t.y);
  // when B appeared can't be averaged, so take the nearest cell's
  color = vec4(s.xyz, at(ivec2(floor(q + 0.5))).w);
}`;

// The most B in each of 16x16 blocks, read back now and then to notice when B has died out.
const probeShader = `${header}
void main() {
  ivec2 n = size(), o = ivec2(gl_FragCoord.xy), lo = o * n / 16, hi = (o + 1) * n / 16;
  float m = 0.0;
  for (int y = lo.y; y < hi.y; y += 2)
    for (int x = lo.x; x < hi.x; x += 2) m = max(m, texelFetch(state, ivec2(x, y), 0).y);
  color = vec4(m, 0, 0, 1);
}`;

const displayShader = `${header}
uniform vec2 scale;
uniform vec3 pal[6];
uniform float relief, history, clock;
vec4 sampleAt(vec2 p) {
  p -= 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 t = p - floor(p);
  return mix(mix(at(i), at(i + ivec2(1, 0)), t.x), mix(at(i + ivec2(0, 1)), at(i + ivec2(1, 1)), t.x), t.y);
}
// how much B there is, 0 to 1, which picks the color and is the height for the relief
float tone(vec2 p) { return clamp(sampleAt(p).y / 0.45, 0.0, 1.0); }
vec3 ramp(float t) {
  float x = t * 4.0;
  int i = min(int(x), 3);
  return mix(pal[i], pal[i + 1], x - float(i));
}
void main() {
  vec2 p = gl_FragCoord.xy * scale;
  vec4 s = sampleAt(p);
  float t = clamp(s.y / 0.45, 0.0, 1.0);
  vec3 c = ramp(t);
  // trails: where B was a moment ago but isn't now
  float ghost = clamp((s.z - s.y) / 0.45, 0.0, 1.0);
  c = mix(c, ramp(0.5), history * 0.55 * ghost);
  // newborn B glows in the accent color and fades to the palette
  float birth = at(ivec2(p)).w;
  if (birth >= 0.0) {
    float youth = exp(-(clock - birth) / ${YOUTH_STEPS}.0);
    c = mix(c, pal[5], history * 0.75 * youth * t);
  }
  // lit from the upper left, as if B were raised up off the page
  vec2 g = vec2(tone(p + vec2(1, 0)) - tone(p - vec2(1, 0)), tone(p + vec2(0, 1)) - tone(p - vec2(0, 1)));
  vec3 n = normalize(vec3(-2.5 * g, 1));
  vec3 l = normalize(vec3(-0.6, 0.6, 0.55));
  float shade = max(dot(n, l), 0.0) / l.z;
  float spec = pow(max(dot(n, normalize(l + vec3(0, 0, 1))), 0.0), 60.0);
  c = c * mix(1.0, 0.35 + 0.65 * shade, relief) + relief * 0.35 * spec;
  if (mapMode) {
    // the saddle-node line k = √F/2 - F: to its right, pure A is the only uniform state
    vec2 f = mapFK(p / vec2(size()));
    float d = f.y - (sqrt(f.x) / 2.0 - f.x);
    if (abs(d) < 1.2 * fwidth(d) && mod(gl_FragCoord.x + gl_FragCoord.y, 16.0) < 9.0) c = mix(c, vec3(1), 0.7);
  }
  color = vec4(c, 1);
}`;

const mapRange = [MAP.kMin, MAP.kMax, MAP.fMin, MAP.fMax];

// options: feed, kill, map, drift and stir, read fresh every frame, so the page can just change
// them. Throws if this browser can't run it.
export const createFlat = (canvas, options) => {
  const gl = canvas.getContext('webgl2', {antialias: false});
  if (!gl)
    throw new Error('This needs WebGL2, which this browser doesn’t have.');
  // Prefer 32-bit floats; half floats are enough to look right if that's all there is.
  const full = gl.getExtension('EXT_color_buffer_float');
  if (!full && !gl.getExtension('EXT_color_buffer_half_float'))
    throw new Error(
      'This needs a GPU that can render to floating point textures.',
    );
  const format = full ? gl.RGBA32F : gl.RGBA16F;

  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(
        'Shader failed to compile: ' + gl.getShaderInfoLog(shader),
      );
    return shader;
  };
  const program = (source) => {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vertexShader));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, source));
    gl.bindAttribLocation(p, 0, 'pos');
    gl.linkProgram(p);
    const uniforms = {};
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const {name, type} = gl.getActiveUniform(p, i);
      uniforms[name.replace('[0]', '')] = {
        location: gl.getUniformLocation(p, name),
        type,
      };
    }
    // run(target, {uniform: value}) draws a full screen triangle into target (null: the screen)
    return (target, values) => {
      gl.useProgram(p);
      for (const [name, value] of Object.entries(values)) {
        const u = uniforms[name];
        if (!u) continue;
        if (u.type === gl.INT || u.type === gl.SAMPLER_2D || u.type === gl.BOOL)
          gl.uniform1i(u.location, value);
        else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.location, value);
        else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.location, value);
        else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.location, value);
        else gl.uniform1f(u.location, value);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fb ?? null);
      if (target) gl.viewport(0, 0, target.width, target.height);
      else gl.viewport(0, 0, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  };

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const runStep = program(stepShader);
  const runSeed = program(seedShader);
  const runBrush = program(brushShader);
  const runCopy = program(copyShader);
  const runAdvect = program(advectShader);
  const runProbe = program(probeShader);
  const runDisplay = program(displayShader);

  const makeTarget = (width, height) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      format,
      width,
      height,
      0,
      gl.RGBA,
      gl.FLOAT,
      null,
    );
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      tex,
      0,
    );
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('This GPU can’t render to floating point textures.');
    return {tex, fb, width, height};
  };
  const free = (t) => {
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fb);
  };
  const probe = makeTarget(16, 16);
  const probeData = new Float32Array(16 * 16 * 4);

  // Phones drop the GPU context when the page sits in the background for a while.
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  let state, next;
  let clock = 0; // simulation steps so far
  // Uniforms most shaders share.
  const common = () => ({
    state: 0,
    mapMode: options.map,
    mapRange,
    fk: [options.feed, options.kill],
    drift: options.drift,
    time: clock / FIELD_STEPS,
    clock,
  });
  const read = (target) => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
  };
  // Runs a shader that reads the state and writes the next one, then swaps them.
  const pass = (run, values = {}) => {
    read(state);
    run(next, {...common(), ...values});
    [state, next] = [next, state];
  };

  // The same drift field as fkAt in the shaders, to show on the card which F and k are on screen.
  const TAU = 2 * Math.PI;
  const wander = (ux, uy, t, c) => {
    const ax = TAU * ux;
    const ay = TAU * uy;
    return (
      0.5 *
      (Math.sin(ax + c[0] * t + 1.3 * Math.sin(ay + c[1] * t)) +
        Math.sin(ay - c[2] * t + 1.3 * Math.sin(ax - c[3] * t + 1)))
    );
  };
  const lineK = (f) => Math.sqrt(f) / 2 - f;
  const fkAt = (ux, uy) => {
    const t = clock / FIELD_STEPS;
    const {feed, kill, drift} = options;
    const f = Math.min(
      0.08,
      Math.max(
        0.008,
        feed + drift * DRIFT_F * wander(ux, uy, t, [0.7, 0.5, 0.6, 0.4]),
      ),
    );
    return {
      feed: f,
      kill:
        lineK(f) +
        kill -
        lineK(feed) +
        drift * DRIFT_K * wander(ux + 0.37, uy + 0.37, t, [0.5, 0.8, 0.4, 0.7]),
    };
  };

  return {
    // Scatters blobs of B, on top of what's there (keep) or on a clean sheet.
    seed(keep, seed) {
      pass(runSeed, {keep, seed: seed % 1000});
    },
    // Fits the grid to the window. Returns whether it's a brand new grid that needs seeding.
    resize() {
      const dpr = Math.min(devicePixelRatio, 2);
      canvas.width = Math.round(innerWidth * dpr);
      canvas.height = Math.round(innerHeight * dpr);
      const width = Math.max(1, Math.round(innerWidth / CELL_PX));
      const height = Math.max(1, Math.round(innerHeight / CELL_PX));
      if (state && state.width === width && state.height === height)
        return false;
      const old = state;
      if (next) free(next);
      state = makeTarget(width, height);
      next = makeTarget(width, height);
      if (!old) return true;
      read(old);
      runCopy(state, common());
      free(old);
      return false;
    },
    // Paints from a to b, given as fractions of the way across and up the screen.
    paint(a, b, radius, erase) {
      const cell = ([x, y]) => [x * state.width, y * state.height];
      pass(runBrush, {
        a: cell(a),
        b: cell(b),
        radius: radius / CELL_PX,
        erase,
        seed: Math.random() * 100,
      });
    },
    // F and k sampled across the screen, to show how far they've drifted.
    samples() {
      const samples = [];
      for (let i = 0; i < 12; i++)
        for (let j = 0; j < 8; j++)
          samples.push(fkAt((i + 0.5) / 12, (j + 0.5) / 8));
      return samples;
    },
    // The most B anywhere, to notice when it has died out.
    most() {
      read(state);
      runProbe(probe, common());
      gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.FLOAT, probeData);
      let most = 0;
      for (let i = 0; i < probeData.length; i += 4)
        most = Math.max(most, probeData[i]);
      return most;
    },
    // Runs some steps and draws. palette is six colors, each [r, g, b].
    frame(steps, palette) {
      for (let i = 0; i < steps; i++) {
        pass(runStep, {da: DA, db: DB});
        clock++;
      }
      if (options.stir > 0 && !options.map && steps)
        pass(runAdvect, {amount: options.stir * 0.04 * steps});
      read(state);
      runDisplay(null, {
        ...common(),
        // when B appeared needs full floats to keep counting steps
        history: full ? 0.7 : 0,
        scale: [state.width / canvas.width, state.height / canvas.height],
        pal: palette.flat(),
        relief: 0.6,
      });
    },
  };
};
