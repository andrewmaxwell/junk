// Independent of the reassigned cloud, its support gate and its exposure.
// A bin-centred full-scale sinusoid reads 0 dBFS (peak amplitude convention).
import {FFT} from './fft.js';

export const WINDOW = 2048;
export const SIZE = WINDOW * 2;
export const BINS = SIZE / 2 + 1;
const fft = new FFT(SIZE, Float64Array);
const re = new Float64Array(SIZE);
const im = new Float64Array(SIZE);
const hann = Float64Array.from(
  {length: WINDOW},
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW),
);

export function spectrum(samples, center, db = new Float32Array(BINS)) {
  const start = Math.round(center) - WINDOW / 2;
  for (let i = 0; i < WINDOW; i++) {
    re[i] = (samples[start + i] ?? 0) * hann[i];
    im[i] = 0;
  }
  fft.transform(re, im, WINDOW);
  for (let k = 0; k < BINS; k++) {
    const scale = (k === 0 || k === BINS - 1 ? 2 : 4) / WINDOW;
    db[k] =
      10 *
      Math.log10(
        Math.max(1e-18, (re[k] * re[k] + im[k] * im[k]) * scale * scale),
      );
  }
  return db;
}

// Local maxima, with quadratic interpolation of log amplitude. One Hann
// main lobe can span multiple bins. Padding only samples it more closely.
export function describe(db, rate) {
  const size = 2 * (db.length - 1);
  let power = 0,
    moment = 0;
  const peaks = [];
  for (let k = 1; k < db.length - 1; k++) {
    const p = 10 ** (db[k] / 10);
    power += p;
    moment += p * k;
    const a = db[k - 1],
      b = db[k],
      c = db[k + 1];
    if (b < -90 || b <= a || b < c) continue;
    const delta = (0.5 * (a - c)) / (a - 2 * b + c);
    peaks.push({
      hz: ((k + delta) * rate) / size,
      db: b - 0.25 * (a - c) * delta,
    });
  }
  peaks.sort((a, b) => b.db - a.db);
  return {
    centroid: power > 1e-9 ? ((moment / power) * rate) / size : null,
    peaks: peaks.filter((p) => p.db >= peaks[0].db - 30).slice(0, 6),
  };
}
