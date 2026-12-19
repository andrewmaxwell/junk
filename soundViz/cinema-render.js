import {weight} from './multiresolution.js';

// Integrate the overlapping scales in linear display light. R = fast rise,
// G = persistent narrow peak, B = remaining field. These are display cues,
// not the reconstructed audio stems in Layers.
function expose(rgb, w, h, view, band, exposure, dpr) {
  const {index, db, tone, distance, onset, bins, step, from, hop} = band;
  const stride = (view.t1 - view.t0) / hop / w;
  const start = view.t0 / hop;
  const span = Math.log(view.f1 / view.f0);
  const first = new Int32Array(w),
    last = new Int32Array(w),
    frac = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const t = start + x * stride;
    const center = t + stride * 0.5;
    const frame = stride < 1 ? Math.floor(center) : Math.ceil(t);
    first[x] = frame * bins;
    last[x] = stride < 1 ? first[x] : (Math.ceil(t + stride) - 1) * bins;
    frac[x] = center - frame;
  }
  for (let y = 0; y < h; y++) {
    const hz = view.f1 * Math.exp((-(y + 0.5) * span) / h);
    const share = weight(index, hz);
    if (!share) continue;
    const pos = hz / step - from;
    const k = Math.floor(pos),
      r = pos - k;
    // Smooth the field across bins. A fitted peak is stored as a
    // distance from each bin, so convert to a common coordinate before
    // interpolating. Never average two separate peak positions.
    const lineWidth = Math.max(0.115, (0.72 * dpr * hz * span) / (step * h));
    for (let x = 0; x < w; x++) {
      let peak = -180,
        at = first[x] + k;
      const end = last[x] + k;
      for (let p = at; p <= end; p += bins) {
        const level = db[p] + r * (db[p + 1] - db[p]);
        if (level > peak) {
          peak = level;
          at = p;
        }
      }
      const dt = stride < 1 ? frac[x] : 0;
      const next = at + bins;
      if (dt) peak += dt * (db[next] + r * (db[next + 1] - db[next]) - peak);
      if (peak + exposure < -94) continue;
      let rise = (onset[at] + r * (onset[at + 1] - onset[at])) / 255;
      if (dt)
        rise +=
          dt *
          ((onset[next] + r * (onset[next + 1] - onset[next])) / 255 - rise);
      let confidence = 0,
        core = 0;
      for (let side = 0; side <= 1; side++) {
        const q = at + side;
        const factor = (side ? r : 1 - r) / 255;
        const a = tone[q] * factor,
          b = dt ? tone[q + bins] * factor : 0;
        if (!a && !b) continue;
        const p = distance[q] / 4096 + r - side;
        const z = dt ? distance[q + bins] / 4096 + r - side : p;
        const c = (1 - dt) * a + dt * b;
        confidence += c;
        if (a && b && Math.abs(z - p) < 1.6) {
          const d = (p + dt * (z - p)) / lineWidth;
          core += c / (1 + d * d);
        } else {
          core +=
            ((1 - dt) * a) / (1 + (p / lineWidth) ** 2) +
            (dt * b) / (1 + (z / lineWidth) ** 2);
        }
      }
      const energy = share * 2 ** ((peak + exposure + 20) / 7.7);
      const i = (y * w + x) * 3;
      const attack = rise * (1 - 0.8 * confidence);
      rgb[i] += energy * attack * 1.3;
      rgb[i + 1] += energy * core * 4.5;
      rgb[i + 2] += energy * (1 - 0.66 * confidence) * (1 - 0.8 * attack);
    }
  }
}

// Downsample before diffusion. Two separable box passes form a triangular
// kernel, with clamped edges so energy doesn't wrap to the opposite side.
function bloom(rgb, w, h, dpr) {
  const scale = Math.max(2, Math.round(3 * dpr));
  const width = Math.ceil(w / scale),
    height = Math.ceil(h / scale);
  const data = new Float32Array(width * height * 3);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / scale) * width;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3,
        j = (row + Math.floor(x / scale)) * 3;
      for (let c = 0; c < 3; c++) data[j + c] += Math.max(0, rgb[i + c] - 0.07);
    }
  }
  const scratch = new Float32Array(data.length);
  function blur(src, dst, lines, length, jump, step, radius) {
    for (let l = 0; l < lines; l++) {
      for (let c = 0; c < 3; c++) {
        const base = l * jump + c;
        let sum = 0;
        for (let i = -radius; i <= radius; i++)
          sum += src[base + Math.min(length - 1, Math.max(0, i)) * step];
        for (let i = 0; i < length; i++) {
          dst[base + i * step] = sum / (radius * 2 + 1);
          sum +=
            src[base + Math.min(length - 1, i + radius + 1) * step] -
            src[base + Math.max(0, i - radius) * step];
        }
      }
    }
  }
  for (const radius of [2, 3]) {
    blur(data, scratch, height, width, width * 3, 3, radius);
    blur(scratch, data, width, height, 3, width * 3, radius);
  }
  for (let y = 0; y < h; y++) {
    const v = Math.max(0, (y + 0.5) / scale - 0.5),
      row = Math.floor(v),
      fy = v - row;
    const dy = row + 1 < height ? width * 3 : 0;
    for (let x = 0; x < w; x++) {
      const u = Math.max(0, (x + 0.5) / scale - 0.5),
        col = Math.floor(u),
        fx = u - col;
      const dx = col + 1 < width ? 3 : 0;
      const i = (y * w + x) * 3,
        j = (row * width + col) * 3;
      for (let c = 0; c < 3; c++) {
        const p = j + c;
        const a = data[p] + fx * (data[p + dx] - data[p]);
        const b = data[p + dy] + fx * (data[p + dy + dx] - data[p + dy]);
        rgb[i + c] += (0.26 * (a + fy * (b - a))) / (scale * scale);
      }
    }
  }
}

// Filmic shoulder in linear light and an sRGB transfer for the PNG. The
// optional float surface keeps specular highlights above diffuse white.
function ramp(headroom) {
  const lut = new Float32Array(32769);
  for (let i = 0; i < lut.length; i++) {
    const x = i / 1024;
    const v = x / (1 + x / headroom);
    lut[i] = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  }
  return lut;
}
const sdr = ramp(1),
  extended = ramp(3);
// Reassigned power is a display cue, not extra energy in the spectrum.
// Fade the broad field as filaments come into focus. The mask comes from
// WebGL (bottom row first), independently of the Cinema palette.
export function addDetail(rgb, w, h, {data, mix}) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = ((h - y - 1) * w + x) * 4;
      const i = (y * w + x) * 3;

      const coherence = data[j + 1] / 255;
      const a = rgb[i],
        t = rgb[i + 1],
        b = rgb[i + 2];
      // Reassignment can create strong-looking structures in quiet
      // regions. Require support from the independent local spectrum.
      const support = (a + t + 0.15 * b) / (a + t + 0.15 * b + 0.16);
      const light = (data[j] / 255) ** 3 * mix * support;
      const attack = a / (a + t + b + 0.01);
      const tonal = (1 - attack) * coherence;
      rgb[i] = a * (1 - 0.83 * mix) + light * attack * 2.5;
      rgb[i + 1] = t * (1 - 0.98 * mix) + light * tonal * 3;
      rgb[i + 2] = b * (1 - 0.91 * mix) + light * (1 - attack - tonal) * 1.6;
    }
  }
}
export function renderCinema(analysis, {view, w, h, dpr, hdr, detail}) {
  const rgb = new Float32Array(w * h * 3);
  for (const band of analysis.bands)
    expose(rgb, w, h, view, band, analysis.exposure, dpr);
  if (detail) addDetail(rgb, w, h, detail);
  bloom(rgb, w, h, dpr);
  const pixels = new Uint8ClampedArray(w * h * 4);
  const highlights = hdr ? new Float16Array(w * h * 4) : null;
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    const amber = rgb[i],
      teal = rgb[i + 1],
      blue = rgb[i + 2];
    const r = Math.min(
      32768,
      Math.round(1024 * (amber * 2.4 + teal * 0.12 + blue * 0.12)),
    );
    const g = Math.min(
      32768,
      Math.round(1024 * (amber * 0.56 + teal * 1.55 + blue * 0.24)),
    );
    const b = Math.min(
      32768,
      Math.round(1024 * (amber * 0.1 + teal * 1.2 + blue * 1.12)),
    );
    pixels[j] = sdr[r] * 255;
    pixels[j + 1] = sdr[g] * 255;
    pixels[j + 2] = sdr[b] * 255;
    pixels[j + 3] = 255;
    if (highlights) {
      highlights[j] = extended[r];
      highlights[j + 1] = extended[g];
      highlights[j + 2] = extended[b];
      highlights[j + 3] = 1;
    }
  }
  return {pixels, highlights};
}
