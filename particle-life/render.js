/*
Particles are drawn as small soft dots, stretched back along their velocity
into streaks, and added together in linear light. Each frame:

1. trails: last frame's picture, faded and moved to where the camera is now,
   with this frame's dots added. So moving particles leave tails, and the tails
   stay put in the world while the camera moves.
2. shrink, blurAcross, blurDown: a small, blurred copy of the bright parts.
3. show: the two added up, with everything but the creature being looked at
   dimmed, tone mapped onto the screen. The tone mapping works on the brightest
   channel and keeps the hue, so dense bodies glow in their own color, and only
   the very brightest go pale. On an HDR screen those go past white instead.
*/

const code = /* wgsl */ `
struct View {
  // in CSS pixels, like everything else on the screen
  size: vec2f,
  // the world point in the middle of the screen, now and last frame
  center: vec2f,
  lastCenter: vec2f,
  zoom: f32,
  lastZoom: f32,
  // the wrapping world's size, in the same units as center
  world: f32,
  dotSize: f32,
  brightness: f32,
  // how much of the last frame is left
  fade: f32,
  // how many steps of motion each streak shows
  streaks: f32,
  // how far particles have moved since the last step, in steps
  ahead: f32,
  glow: f32,
  pixelRatio: f32,
  // the circle that isn't dimmed: xy = middle, z = radius, w = how dim the rest is
  spot: vec4f,
  // how far the body around each crowded particle reaches, and how bright it is
  bodySize: f32,
  bodyLight: f32,
  colors: array<vec4f, 16>,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
@group(0) @binding(2) var<storage, read> colors: array<u32>;
@group(0) @binding(3) var source: texture_2d<f32>;
@group(0) @binding(4) var linear_: sampler;
@group(0) @binding(5) var glow: texture_2d<f32>;

struct Dot {
  @builtin(position) position: vec4f,
  // in pixels: x along the streak, y across it
  @location(0) local: vec2f,
  @location(1) color: vec3f,
  // x = dot radius, y = half the streak's length
  @location(2) @interpolate(flat) shape: vec2f,
}

// Loose particles are dim, and ones packed into a body are bright. crowd is
// the number of neighbors, 1 if particles were spread evenly.
fn light(crowd: f32) -> f32 {
  return mix(0.1, 1.5, smoothstep(0.3, 2.6, crowd));
}

@vertex
fn dotVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) i: u32) -> Dot {
  let v = vertex % 6u;
  var corners = array(
    vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1),
    vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1),
  );
  let particle = particles[i];

  // where it is relative to the camera, the short way around the world
  var d = particle.xy + particle.zw * view.ahead - view.center;
  d -= view.world * round(d / view.world);
  let screen = d * view.zoom + view.size * 0.5;

  // dots grow slower than the zoom, so close up they stay distinct particles
  // instead of blurring into each other
  let r = view.dotSize * sqrt(view.zoom) * 0.5;
  let vel = particle.zw * view.zoom;
  let speed = length(vel);
  let halfLen = speed * view.streaks * 0.5;
  var dir = vec2f(1, 0);
  if (speed > 1e-6) {
    dir = vel / speed;
  }
  let local = corners[v] * vec2f(r + halfLen, r);
  let p = screen - dir * halfLen + dir * local.x + vec2f(-dir.y, dir.x) * local.y;

  var out: Dot;
  out.position = vec4f(p / view.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
  out.local = local;
  // a longer streak spreads the same light over more pixels, and zoomed in,
  // dots get brighter to make up for the space between them. A dot that sits
  // still adds up to the same brightness however slowly trails fade.
  let color = view.colors[colors[i] & 15u].rgb * light(f32(colors[i] >> 4u) / 1024.0);
  out.color = color * view.brightness * (1.0 - view.fade) * sqrt(view.zoom) * r / (r + halfLen);
  out.shape = vec2f(r, halfLen);

  // The second square, if there is one, is a wide, faint disk around a crowded
  // particle. Together they fill in the cell it's part of.
  if (vertex >= 6u) {
    let crowd = f32(colors[i] >> 4u) / 1024.0;
    let wide = view.bodySize * view.zoom * step(1.2, crowd);
    out.position = vec4f((screen + corners[v] * wide) / view.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
    out.local = corners[v] * wide;
    out.shape = vec2f(wide, 0.0);
    out.color = view.colors[colors[i] & 15u].rgb * smoothstep(1.2, 2.6, crowd) *
      view.bodyLight * view.brightness * (1.0 - view.fade);
  }
  return out;
}

@fragment
fn dotFragment(in: Dot) -> @location(0) vec4f {
  let along = max(abs(in.local.x) - in.shape.y, 0.0);
  let glow = saturate(1.0 - length(vec2f(along, in.local.y)) / in.shape.x);
  return vec4f(in.color * glow, 1);
}

@vertex
fn fullscreen(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f {
  var corners = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(corners[v], 0, 1);
}

@fragment
fn fadeFragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  // where this pixel's place in the world was on the last frame
  var moved = view.center - view.lastCenter;
  moved -= view.world * round(moved / view.world);
  let fromCenter = (position.xy / view.pixelRatio - view.size * 0.5) / view.zoom;
  let uv = (fromCenter + moved) * view.lastZoom / view.size + 0.5;
  let c = textureSampleLevel(source, linear_, uv, 0.0).rgb;
  let onScreen = all(uv >= vec2f(0)) && all(uv <= vec2f(1));
  return vec4f(select(vec3f(0), c * view.fade, onScreen), 1);
}

// The glow is a quarter of the size of the screen. Each of its pixels starts as
// the average of the 16 it covers, in four samples between four pixels each.
@fragment
fn shrinkFragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = 1.0 / vec2f(textureDimensions(source));
  var sum = vec3f(0);
  for (var k = 0; k < 4; k++) {
    let corner = vec2f(f32(k % 2), f32(k / 2)) * 2.0 - 1.0;
    let c = textureSampleLevel(source, linear_, (position.xy * 4.0 + corner) * pixel, 0.0).rgb;
    // loose dust doesn't glow, or it would turn the background gray
    sum += c * smoothstep(0.15, 0.9, max(c.r, max(c.g, c.b)));
  }
  return vec4f(sum / 4.0, 1);
}

fn blur(position: vec2f, across: vec2f) -> vec4f {
  let pixel = 1.0 / vec2f(textureDimensions(source));
  var sum = vec3f(0);
  var total = 0.0;
  for (var k = -14; k <= 14; k++) {
    let x = f32(k);
    let weight = exp(-x * x / 50.0);
    sum += weight * textureSampleLevel(source, linear_, (position + across * x) * pixel, 0.0).rgb;
    total += weight;
  }
  return vec4f(sum / total, 1);
}

@fragment
fn blurAcross(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return blur(position.xy, vec2f(1, 0));
}

@fragment
fn blurDown(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return blur(position.xy, vec2f(0, 1));
}

fn encode(c: vec3f) -> vec3f {
  return select(1.055 * pow(max(c, vec3f(1e-6)), vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c < vec3f(0.0031308));
}

@fragment
fn showFragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let screen = position.xy / view.pixelRatio;
  var c = textureLoad(source, vec2i(position.xy), 0).rgb;
  c += view.glow * textureSampleLevel(glow, linear_, screen / view.size, 0.0).rgb;
  let away = smoothstep(view.spot.z * 0.8, view.spot.z * 1.3, distance(screen, view.spot.xy));
  c *= 1.0 - view.spot.w * away;

  let top = max(c.r, max(c.g, c.b)) + 1e-6;
  let hot = smoothstep(1.5, 9.0, top);
  var out = mix(c / top, vec3f(1), 0.45 * hot) * (1.0 - exp(-top));
  if (HDR) {
    out *= 1.0 + 1.5 * hot;
  }
  // a little noise hides the steps between the darkest grays
  let noise = fract(52.9829189 * fract(dot(position.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(encode(out) + noise / 255.0, 1);
}
`;

const lightFormat = 'rgba16float';

/** format: the canvas's, which is rgba16float if it can go past white. */
export const makeRenderer = (device, context, format) => {
  const module = device.createShaderModule({
    label: 'render',
    code: `const HDR = ${format === 'rgba16float'};\n${code}`,
  });
  const pipeline = (vertex, fragment, targetFormat, blend) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: {module, entryPoint: vertex},
      fragment: {
        module,
        entryPoint: fragment,
        targets: [{format: targetFormat, blend}],
      },
    });
  const add = {srcFactor: 'one', dstFactor: 'one'};
  const dots = pipeline('dotVertex', 'dotFragment', lightFormat, {
    color: add,
    alpha: add,
  });
  const fade = pipeline('fullscreen', 'fadeFragment', lightFormat);
  const shrink = pipeline('fullscreen', 'shrinkFragment', lightFormat);
  const blurAcross = pipeline('fullscreen', 'blurAcross', lightFormat);
  const blurDown = pipeline('fullscreen', 'blurDown', lightFormat);
  const show = pipeline('fullscreen', 'showFragment', format);

  const viewBuffer = device.createBuffer({
    size: 96 + 16 * 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
  });

  // trails[now] is drawn from trails[1 - now]
  let trails,
    glows,
    fadeGroups,
    shrinkGroups,
    acrossGroup,
    downGroup,
    showGroups;
  let now = 0;
  let dotGroup, dotBuffer;

  const resize = (width, height) => {
    for (const t of [...(trails ?? []), ...(glows ?? [])]) t.destroy();
    const texture = (w, h) =>
      device.createTexture({
        size: [w, h],
        format: lightFormat,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    trails = [texture(width, height), texture(width, height)];
    const small = [Math.ceil(width / 4), Math.ceil(height / 4)];
    glows = [texture(...small), texture(...small)];
    const group = (pipe, entries) =>
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: Object.entries(entries).map(([binding, resource]) => ({
          binding: +binding,
          resource,
        })),
      });
    const picture = (texture) => ({3: texture.createView(), 4: sampler});
    const reading = (texture) => ({
      0: {buffer: viewBuffer},
      ...picture(texture),
    });
    fadeGroups = trails.map((_, i) => group(fade, reading(trails[1 - i])));
    shrinkGroups = trails.map((t) => group(shrink, picture(t)));
    acrossGroup = group(blurAcross, picture(glows[0]));
    downGroup = group(blurDown, picture(glows[1]));
    showGroups = trails.map((t) =>
      group(show, {...reading(t), 5: glows[0].createView()}),
    );
  };

  /** sim: its particle buffers; v: see View. */
  const draw = (encoder, sim, v) => {
    if (dotBuffer !== sim.particles) {
      dotBuffer = sim.particles;
      dotGroup = device.createBindGroup({
        layout: dots.getBindGroupLayout(0),
        entries: [viewBuffer, sim.particles, sim.colors].map(
          (buffer, binding) => ({binding, resource: {buffer}}),
        ),
      });
    }

    const data = new Float32Array(24 + 16 * 4);
    data.set([
      ...v.size,
      ...v.center,
      ...v.lastCenter,
      v.zoom,
      v.lastZoom,
      v.world,
      v.dotSize,
      v.brightness,
      v.fade,
      v.streaks,
      v.ahead,
      v.glow,
      v.pixelRatio,
      ...v.spot,
      v.bodySize,
      v.bodyLight,
    ]);
    v.colors.forEach((rgb, i) => data.set(rgb, 24 + i * 4));
    device.queue.writeBuffer(viewBuffer, 0, data);

    const pass = (view, draws) => {
      const renderPass = encoder.beginRenderPass({
        colorAttachments: [{view, loadOp: 'clear', storeOp: 'store'}],
      });
      for (const [pipe, group, ...counts] of draws) {
        renderPass.setPipeline(pipe);
        renderPass.setBindGroup(0, group);
        renderPass.draw(...counts);
      }
      renderPass.end();
    };
    now = 1 - now;
    pass(trails[now].createView(), [
      [fade, fadeGroups[now], 3],
      [dots, dotGroup, v.bodyLight ? 12 : 6, sim.numParticles],
    ]);
    pass(glows[0].createView(), [[shrink, shrinkGroups[now], 3]]);
    pass(glows[1].createView(), [[blurAcross, acrossGroup, 3]]);
    pass(glows[0].createView(), [[blurDown, downGroup, 3]]);
    pass(context.getCurrentTexture().createView(), [
      [show, showGroups[now], 3],
    ]);
  };

  return {resize, draw};
};
