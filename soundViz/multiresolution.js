import {FFT} from './fft.js';

export const BASS_FLOOR = 20;
// Crossfade adjacent analyses over half an octave. No time or frequency
// coordinate is moved, and the choice of window never depends on zoom.
const CROSSINGS = [90, 180, 360, 900, 2400, 6400];
const EDGE = 2 ** 0.25;
export const WINDOWS = Array.from({length: 7}, (_, i) => 16384 >> i);
const clamp = (x) => Math.min(1, Math.max(0, x));
function smooth(x) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}
export function weight(index, hz) {
  const up = index ? smooth(0.5 + 2 * Math.log2(hz / CROSSINGS[index - 1])) : 1;
  const down =
    index < CROSSINGS.length
      ? 1 - smooth(0.5 + 2 * Math.log2(hz / CROSSINGS[index]))
      : 1;
  return up * down;
}

// Periodic Hann. Twofold zero padding samples the main lobe finely enough
// for a quadratic peak fit. It adds no information to the input window.
function analyzer(n) {
  const fft = new FFT(n * 2);
  const re = new Float32Array(n * 2),
    im = new Float32Array(n * 2);
  const window = Float32Array.from(
    {length: n},
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n),
  );
  return (samples, t, from, to, db, offset) => {
    const start = Math.round(t) - n / 2;
    for (let i = 0; i < n; i++) {
      re[i] = (samples[start + i] ?? 0) * window[i];
      im[i] = 0;
    }
    fft.transform(re, im, n);
    for (let k = from; k <= to; k++) {
      const scale = (k === 0 || k === n ? 2 : 4) / n;
      const power = (re[k] * re[k] + im[k] * im[k]) * scale * scale;
      db[offset + k - from] = 10 * Math.log10(Math.max(1e-16, power));
    }
  };
}

// A fresh local spectrum for inspection, independent of raster pooling,
// contrast, the bloom pass and the time lattice.
export function inspectBand({samples}, t, hz) {
  const index = WINDOWS.findIndex((_, i) => weight(i, hz) >= 0.5);
  const n = WINDOWS[index],
    db = new Float32Array(n + 1);
  analyzer(n)(samples, t, 0, n, db, 0);
  return {db, size: n * 2, n, share: weight(index, hz)};
}

function analyzeBand(samples, rate, index, hist) {
  const n = WINDOWS[index],
    step = rate / (2 * n);
  const low = index ? CROSSINGS[index - 1] / EDGE : BASS_FLOOR;
  const high = index < CROSSINGS.length ? CROSSINGS[index] * EDGE : rate / 2;
  if (low >= rate / 2) return null;
  const from = Math.max(0, Math.floor(low / step) - 10);
  const to = Math.min(n, Math.ceil(high / step) + 10);
  const bins = to - from + 1;
  // Bound the number of frames on long takes, with at least 75% overlap.
  const hop = Math.min(
    n / 4,
    Math.max(n / 16, Math.ceil(samples.length / 32000)),
  );
  const frames = Math.ceil((samples.length - 1) / hop) + 2;
  const db = new Float32Array(frames * bins);
  const read = analyzer(n);
  for (let j = 0; j < frames; j++)
    read(samples, j * hop, from, to, db, j * bins);
  const onset = new Uint8Array(db.length);
  const tone = new Uint8Array(db.length);
  const distance = new Int16Array(db.length);
  const reach = Math.max(1, Math.round(Math.max(n * 0.28, rate * 0.011) / hop));
  // A transient must rise above the recent past in a small frequency
  // neighbourhood. Use a local maximum so vibrato alone rarely triggers it.
  const past = Math.max(reach, Math.round((rate * 0.012) / hop));
  for (let j = 0; j < frames; j++) {
    const base = j * bins;
    const prev = Math.max(0, j - past) * bins;
    const before = Math.max(0, j - reach) * bins;
    const after = Math.min(frames - 1, j + reach) * bins;
    for (let k = 0; k < bins; k++) {
      const at = base + k,
        b = db[at];
      if (b < -108) continue;
      if (k >= 2 && k < bins - 2) {
        const p = prev + k;
        const floor = Math.max(
          db[p - 2],
          db[p - 1],
          db[p],
          db[p + 1],
          db[p + 2],
        );
        onset[at] = Math.round(255 * smooth((b - floor - 4) / 19));
      }
      if (k === 0 || k >= bins - 1 || b < db[at - 1] || b <= db[at + 1])
        continue;
      const a = db[at - 1],
        c = db[at + 1];
      const delta = (0.5 * (a - c)) / (a - 2 * b + c);
      const peak = b - 0.25 * (a - c) * delta;
      if (weight(index, (from + k + delta) * step) > 0.5)
        hist[Math.min(120, Math.max(0, Math.round(peak + 120)))]++;
      const shoulder = Math.max(
        db[base + Math.max(0, k - 4)],
        db[base + Math.min(bins - 1, k + 4)],
      );
      const sustained = Math.min(
        Math.max(db[before + k - 1], db[before + k], db[before + k + 1]),
        Math.max(db[after + k - 1], db[after + k], db[after + k + 1]),
      );
      const confidence =
        smooth((peak - shoulder - 3) / 15) *
        smooth((sustained - peak + 18) / 14);
      if (confidence < 0.02) continue;
      // Store a signed distance only near a measured maximum. The renderer
      // interpolates the position, never the space between unrelated peaks.
      for (let r = -2; r <= 2; r++) {
        if (k + r < 0 || k + r >= bins) continue;
        const q = at + r;
        const value = Math.round(255 * confidence);
        if (tone[q] && Math.abs(distance[q]) <= Math.abs(r - delta) * 4096)
          continue;
        tone[q] = value;
        distance[q] = Math.round((r - delta) * 4096);
      }
    }
  }
  return {index, n, step, from, bins, hop, frames, db, onset, tone, distance};
}

export function multiresolution({samples, sampleRate}) {
  const hist = new Uint32Array(121);
  const bands = WINDOWS.map((_, index) =>
    analyzeBand(samples, sampleRate, index, hist),
  ).filter(Boolean);
  // A single recording-wide exposure. Limit the lift so digital silence
  // and a faint noise floor never become a bright picture by themselves.
  let count = hist.reduce((s, v) => s + v, 0) * 0.002;
  let top = 120;
  while (top > 0 && (count -= hist[top]) > 0) top--;
  return {bands, exposure: Math.max(-6, Math.min(25, 120 - top - 15))};
}
