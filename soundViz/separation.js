// First extract persistent sinusoidal peaks. Then use a shorter window to
// separate brief events in the remainder. Both passes preserve complex phase.
import {FFT} from './fft.js';

const TAU = 2 * Math.PI;
export const HOP = 256;
export const LONG = 2048;
export const SHORT = 512;
export const STEP = 128;

function smooth(x) {
  x = Math.max(0, Math.min(1, x));
  return x * x * (3 - 2 * x);
}

function transform(n) {
  const fft = new FFT(n, Float64Array);
  const w = Float64Array.from(
    {length: n},
    (_, i) => 0.5 - 0.5 * Math.cos((TAU * i) / n),
  );
  const re = new Float64Array(n),
    im = new Float64Array(n);
  const power = new Float64Array(n / 2 + 1);
  function read(samples, center) {
    for (let i = 0; i < n; i++) {
      re[i] = (samples[center + i - n / 2] ?? 0) * w[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    for (let i = 0; i < power.length; i++)
      power[i] = (re[i] * re[i] + im[i] * im[i]) * (4 / n) ** 2;
    return power;
  }
  // Conjugate for the inverse FFT. Divide by the actual overlapping
  // squared windows at the boundaries as well as in the interior.
  function extract(samples, hop, count, maskAt) {
    const out = new Float32Array(samples.length),
      norm = new Float32Array(samples.length);
    for (let j = 0; j < count; j++) {
      read(samples, j * hop);
      const mask = maskAt(j);
      for (let i = 0; i < n; i++) {
        const gain = mask[Math.min(i, n - i)];
        re[i] *= gain;
        im[i] *= -gain;
      }
      fft.transform(re, im);
      for (let i = 0; i < n; i++) {
        const at = j * hop + i - n / 2;
        if (at < 0 || at >= out.length) continue;
        out[at] += (re[i] * w[i]) / n;
        norm[at] += w[i] * w[i];
      }
    }
    for (let i = 0; i < out.length; i++) out[i] /= norm[i];
    return out;
  }
  return {read, extract};
}

// Compare with the shoulders outside the main lobe, then interpolate in
// log power. A single isolated spectrum is insufficient evidence of a tone.
function candidates(p, rate) {
  const peaks = [];
  let mean = 0,
    maximum = 0;
  for (const v of p) {
    mean += v / p.length;
    maximum = Math.max(maximum, v);
  }
  for (let i = 2; i < p.length - 2; i++) {
    if (p[i] < 1e-9 || p[i] <= p[i - 1] || p[i] < p[i + 1]) continue;
    // Neighbouring voice harmonics can be only four bins apart.
    // Use the inner shoulders if the outer pair lands on another peak.
    const sides = (d) => (p[i - d] ?? p[i + d]) + (p[i + d] ?? p[i - d]);
    const near =
      maximum < 25 * mean
        ? (sides(2) + sides(3)) / 4
        : (Math.min(p[i - 2], p[i - 3] ?? Infinity) +
            Math.min(p[i + 2], p[i + 3] ?? Infinity)) /
          2;
    const far = (sides(3) + sides(4) + sides(5)) / 6;
    const ratio = p[i] / (Math.min(near, far) + 1e-15);
    // At 70 Hz the harmonics are three bins apart. Both shoulders can
    // lie on adjacent partials. Admit strong low peaks for the harmonic
    // check only, requiring independent evidence from the other peaks.
    const crowded = (i * rate) / LONG < 650 && p[i] > 10 * mean;
    if (ratio < 2 && !crowded) continue;
    const a = Math.log(Math.max(1e-30, p[i - 1])),
      b = Math.log(p[i]),
      c = Math.log(Math.max(1e-30, p[i + 1]));
    const delta = (0.5 * (a - c)) / (a - 2 * b + c);
    const hz = ((i + delta) * rate) / LONG;
    if (hz < 60) continue;
    peaks.push({
      crowded,
      contrast: p[i] / (mean + 1e-15),
      hz,
      db: (10 / Math.LN10) * (b - 0.25 * (a - c) * delta),
      ratio,
    });
  }
  return peaks.sort((a, b) => b.db - a.db).slice(0, 72);
}

// A low-pass noise band can also have three roughly aligned peaks.
// Check for actual repetition one proposed period apart in the waveform.
// Remove the local mean to avoid treating a DC offset as periodic.
function repeats(samples, center, rate, pitch) {
  const lag = Math.round(rate / pitch);
  const from = Math.max(0, center - LONG / 2);
  const end = Math.min(samples.length, center + LONG / 2) - lag;
  const n = end - from;
  if (n < lag) return false;
  let a = 0,
    b = 0,
    aa = 0,
    bb = 0,
    ab = 0;
  for (let i = from; i < end; i++) {
    const x = samples[i],
      y = samples[i + lag];
    a += x;
    b += y;
    aa += x * x;
    bb += y * y;
    ab += x * y;
  }
  return (
    ab - (a * b) / n >
    0.42 * Math.sqrt(Math.max(0, (aa - (a * a) / n) * (bb - (b * b) / n)))
  );
}

function trackPeaks(samples, rate, tf, count) {
  const tracks = [];
  let active = [];
  for (let j = 0; j < count; j++) {
    const candidatesAtTime = candidates(tf.read(samples, j * HOP), rate);
    // Look for a common pitch *before* filtering short tracks. Three
    // prominent peaks can corroborate a vowel during a rapid onset or
    // release. Only accept actual measured local maxima, never synthesize
    // missing multiples of the inferred pitch.
    const anchors = candidatesAtTime.filter(
      (p) => p.contrast > 10 && (p.ratio > 4 || p.crowded),
    );
    const guess = numberPartials(anchors, false);
    const pitch = guess && repeats(samples, j * HOP, rate, guess) ? guess : 0;
    for (const p of candidatesAtTime) {
      const n = pitch ? Math.round(p.hz / pitch) : 0;
      p.supported =
        n >= 1 &&
        n <= 24 &&
        p.contrast > 1.5 &&
        Math.abs(p.hz - n * pitch) < Math.min(0.22 * pitch, 9 + 0.016 * p.hz)
          ? n
          : 0;
    }
    const peaks = candidatesAtTime.filter((p) => p.ratio >= 4 || p.supported);
    const next = [];
    // Strongest first, one match per track. Predict from the last two
    // estimates but bound the extrapolation when a peak changes direction.
    for (const point of peaks) {
      let best = 1,
        match = -1;
      for (let k = 0; k < active.length; k++) {
        const pts = active[k].points,
          last = pts.at(-1);
        const drift = last.hz - (pts.at(-2)?.hz ?? last.hz);
        const family = point.supported && point.supported === last.supported;
        const tolerance =
          (rate / LONG) * 0.52 + (family ? 0.023 : 0.005) * last.hz;
        const cost =
          Math.abs(point.hz - last.hz - 0.65 * drift) / tolerance +
          Math.abs(point.db - last.db) / (family ? 48 : 32);
        if (cost < best) {
          best = cost;
          match = k;
        }
      }
      let track;
      if (match >= 0) track = active.splice(match, 1)[0];
      else {
        track = {start: j, points: []};
        tracks.push(track);
      }
      track.points.push(point);
      next.push(track);
    }
    active = next;
  }
  return tracks.filter(({points}) => {
    const supported = points.reduce((sum, p) => sum + Number(!!p.supported), 0);
    if (
      supported >= Math.max(4, Math.ceil((0.018 * rate) / HOP)) &&
      supported >= 0.4 * points.length
    )
      return true;
    if (points.length < Math.max(6, Math.ceil((0.038 * rate) / HOP)))
      return false;
    let strong = 0;
    for (const p of points)
      if (
        p.ratio > 18 &&
        (points.length >= 16 || p.contrast > 16 || p.ratio > 150)
      )
        strong++;
    const meanChange =
      points
        .slice(1)
        .reduce((sum, p, i) => sum + Math.abs(p.db - points[i].db), 0) /
      (points.length - 1);
    return (
      strong >= points.length * 0.5 && (points.length >= 16 || meanChange < 1.6)
    );
  });
}

// Only label a harmonic series when several tracks agree. Do not force
// every peak to an integer multiple or throw away stretched piano partials.
function numberPartials(frame, label = true) {
  if (frame.length < 3) return;
  const sorted = frame
    .slice()
    .sort((a, b) => b.db - a.db)
    .slice(0, 24);
  let best = 0,
    root = 0;
  for (const p of sorted.slice(0, 8)) {
    for (let divisor = 1; divisor <= 6; divisor++) {
      const f = p.hz / divisor;
      if (f < 60 || f > 1800) continue;
      let score = 0,
        hits = 0;
      for (const q of sorted) {
        const n = Math.round(q.hz / f);
        if (n < 1 || n > 32) continue;
        const error =
          Math.abs(q.hz - n * f) /
          Math.min(0.22 * f, (label ? 3 : 7) + 0.012 * q.hz);
        if (error >= 1) continue;
        score +=
          ((1 - error * error) * 10 ** ((q.db - sorted[0].db) / 40)) /
          Math.sqrt(n);
        hits++;
      }
      if (hits >= 3 && score > best) {
        best = score;
        root = f;
      }
    }
  }
  if (best < 0.85) return;
  if (!label) return root;
  for (const p of frame) {
    const n = Math.round(p.hz / root);
    if (
      n >= 1 &&
      n <= 32 &&
      Math.abs(p.hz - root * n) < Math.min(0.22 * root, 3 + 0.012 * p.hz)
    ) {
      p.order = n;
      p.root = root;
    }
  }
}

function tonal(samples, rate) {
  const tf = transform(LONG),
    count = Math.ceil(samples.length / HOP) + 1;
  const tracks = trackPeaks(samples, rate, tf, count);
  const frames = Array.from({length: count}, () => []);
  tracks.forEach(({start, points}) =>
    points.forEach((p, i) => frames[start + i].push(p)),
  );
  const mask = new Float32Array(LONG / 2 + 1);
  const harmonic = tf.extract(samples, HOP, count, (j) => {
    mask.fill(0);
    numberPartials(frames[j]);
    for (const p of frames[j]) {
      const center = (p.hz * LONG) / rate;
      const confidence =
        p.supported && p.crowded
          ? 1
          : p.supported
            ? smooth((p.ratio - 1) / 5)
            : smooth((p.ratio - 4) / 16);
      for (
        let k = Math.max(0, Math.floor(center) - 3);
        k <= Math.min(mask.length - 1, Math.ceil(center) + 3);
        k++
      ) {
        const gain = confidence * smooth((2.8 - Math.abs(k - center)) / 1.3);
        mask[k] = Math.max(mask[k], gain);
      }
    }
    return mask;
  });
  return {harmonic, tracks};
}

// Short-window spectral bursts stand out against local energy on *both*
// sides. Average small frequency groups so a random peak in stationary
// noise doesn't turn into a click. An attack followed by a sustained tone
// is measured after tonal subtraction.
function bursts(samples, rate) {
  const tf = transform(SHORT),
    count = Math.ceil(samples.length / STEP) + 1;
  const group = 8,
    bands = SHORT / 2 / group;
  const energy = new Float32Array(count * bands);
  for (let j = 0; j < count; j++) {
    const p = tf.read(samples, j * STEP);
    for (let k = 0; k < SHORT / 2; k++)
      energy[j * bands + Math.floor(k / group)] += p[k];
  }
  const inner = Math.round((0.016 * rate) / STEP),
    outer = Math.round((0.045 * rate) / STEP);
  const mask = new Float32Array(SHORT / 2 + 1),
    gains = new Float32Array(bands);
  return tf.extract(samples, STEP, count, (j) => {
    for (let b = 0; b < bands; b++) {
      let before = 0,
        after = 0,
        nb = 0,
        na = 0;
      for (let d = inner; d <= outer; d++) {
        if (j >= d) {
          before += energy[(j - d) * bands + b];
          nb++;
        }
        if (j + d < count) {
          after += energy[(j + d) * bands + b];
          na++;
        }
      }
      const base = Math.max(before / (nb || 1), after / (na || 1));
      gains[b] = smooth((energy[j * bands + b] / (base + 1e-15) - 2) / 5);
    }
    for (let k = 0; k < mask.length; k++) {
      const x = Math.max(0, Math.min(bands - 1, k / group - 0.5)),
        i = Math.floor(x);
      mask[k] =
        gains[i] + (x - i) * (gains[Math.min(i + 1, bands - 1)] - gains[i]);
    }
    return mask;
  });
}

export function separate({samples, sampleRate}) {
  const {harmonic, tracks} = tonal(samples, sampleRate);
  const noise = samples.map((v, i) => v - harmonic[i]);
  const transient = bursts(noise, sampleRate);
  for (let i = 0; i < noise.length; i++) noise[i] -= transient[i];
  return {harmonic, transient, noise, tracks};
}

// Render the actual resynthesized residual layers, with a common fixed
// -90..0 dBFS palette. No normalization per stem or per viewport.
export function field(samples, n, hop) {
  const tf = transform(n),
    frames = Math.ceil(samples.length / hop) + 1;
  const bins = n / 2 + 1;
  const data = new Uint8ClampedArray(frames * bins);
  for (let j = 0; j < frames; j++) {
    const p = tf.read(samples, j * hop);
    for (let k = 0; k < bins; k++)
      data[j * bins + k] = ((90 + 10 * Math.log10(p[k])) * 255) / 90;
  }
  return data;
}
