import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectBand,
  multiresolution,
  weight,
  WINDOWS,
} from './multiresolution.js';
import {addDetail, renderCinema} from './cinema-render.js';
import {describe} from './spectrum.js';
import {clipFor} from './playback.js';

const sampleRate = 48000;
const tone = (hz) => ({
  sampleRate,
  samples: Float32Array.from(
    {length: sampleRate},
    (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate),
  ),
});
const view = {t0: 0, t1: sampleRate, f0: 20, f1: 24000};

test('overlap weights cover the log axis without dips or doubling', () => {
  for (let f = 20; f <= 24000; f *= 1.001) {
    const sum = WINDOWS.reduce((a, _, i) => a + weight(i, f), 0);
    assert.ok(Math.abs(sum - 1) < 1e-8);
  }
});
test('local measurements recover half-scale sinusoids at all seven scales', () => {
  for (const [i, f] of [47, 126, 255, 440, 1400, 4200, 10500].entries()) {
    const {db, n} = inspectBand(tone(f), 24000, f);
    assert.equal(n, WINDOWS[i]);
    const peak = describe(db, sampleRate).peaks[0];
    assert.ok(Math.abs(peak.hz - f) < (sampleRate / (2 * n)) * 0.01);
    assert.ok(Math.abs(peak.db + 6.02) < 0.03);
  }
  const low = inspectBand(tone(20), 24000, 20);
  assert.ok(Math.abs(describe(low.db, sampleRate).peaks[0].hz - 20) < 0.02);
});
test('deep bass survives playback and remains a tonal ridge through zoom', () => {
  const rec = tone(47);
  const {samples} = clipFor(rec, view);
  const rms = Math.sqrt(
    samples.reduce((s, v) => s + v * v, 0) / samples.length,
  );
  assert.ok(rms > 0.34 && rms < 0.36);
  const analysis = multiresolution(rec);
  for (const bounds of [view, {t0: 14000, t1: 34000, f0: 40, f1: 56}]) {
    const h = 480,
      w = 64;
    const options = {
      w,
      h,
      dpr: 1,
      view: bounds,
      hdr: !!globalThis.Float16Array,
    };
    const {pixels, highlights} = renderCinema(analysis, options);
    const y = Math.floor(
      (h * Math.log(bounds.f1 / 47)) / Math.log(bounds.f1 / bounds.f0),
    );
    const j = 4 * (w * y + w / 2);
    assert.ok(pixels[j + 1] > pixels[j] && pixels[j + 1] > 200);
    if (highlights)
      assert.ok(highlights[j + 1] > 1 && highlights.every(Number.isFinite));
    assert.deepEqual(
      pixels,
      renderCinema(analysis, {...options, hdr: false}).pixels,
    );
  }
});
test('treble resolves two impulses 8 ms apart with a silent gap', () => {
  const samples = new Float32Array(12000);
  samples[4800] = samples[5184] = 1;
  const band = multiresolution({sampleRate, samples}).bands.at(-1);
  const at = (t) => Math.round(t / band.hop) * band.bins + 50;
  for (const t of [4800, 5184]) {
    assert.ok(band.db[at(t)] > -40);
    assert.equal(band.onset[at(t)], 255);
    assert.equal(band.tone[at(t)], 0);
  }
  assert.ok(band.db[at(4992)] < -120);
});
test('silence stays black including bloom and padding at the boundaries', () => {
  const a = multiresolution({samples: new Float32Array(48000), sampleRate});
  const {pixels} = renderCinema(a, {w: 93, h: 37, dpr: 2, view});
  assert.ok(pixels.every((v, i) => v === (i % 4 === 3 ? 255 : 0)));
});

test('fine detail uses the correct row and leaves unsupported silence black', () => {
  const rgb = new Float32Array([0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  const data = new Uint8Array(16).fill(255);
  data[8] = 0;
  addDetail(rgb, 2, 2, {data, mix: 1});
  assert.ok(rgb[1] < 0.03 && rgb[4] > 2);
  assert.ok(rgb.slice(6).every((v) => v === 0));
});
test('Cinema crosses the half-bin boundary without a color step', () => {
  const band = {
    index: 0,
    step: 1,
    from: 39,
    bins: 4,
    hop: 1,
    db: new Float32Array(16).fill(-32),
    onset: new Uint8Array(16),
    distance: new Int16Array(16),
    tone: new Uint8Array(16),
  };
  for (let i = 0; i < 16; i += 4) band.tone[i + 1] = 255;
  const {pixels} = renderCinema(
    {bands: [band], exposure: 0},
    {w: 1, h: 101, dpr: 1, view: {t0: 0, t1: 1, f0: 40.49, f1: 40.51}},
  );
  for (let i = 4; i < pixels.length; i++)
    assert.ok(Math.abs(pixels[i] - pixels[i - 4]) < 4);
});
