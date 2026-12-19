import test from 'node:test';
import assert from 'node:assert/strict';
import {describe, spectrum, BINS} from './spectrum.js';
import {raster} from './reference.js';
import {scalesFor, fullSpan} from './render.js';
import {blendScales, SHARE_ROWS, rowScaleFor} from './ridge.js';
import {analyzeCells} from './reassign.js';
import {render, SAMPLE_RATE as rate} from './signals/signals.js';

const tones = (...fs) =>
  Float32Array.from({length: 16000}, (_, i) =>
    fs.reduce((s, f) => s + 0.3 * Math.sin((2 * Math.PI * i * f) / rate), 0),
  );
test('isolated tones report peak dBFS, including between FFT samples', () => {
  for (const f of [440, 937.5, 2037.1]) {
    const {peaks, centroid} = describe(spectrum(tones(f), 8192), rate);
    assert.ok(Math.abs(peaks[0].hz - f) < 0.1);
    assert.ok(Math.abs(peaks[0].db - 20 * Math.log10(0.3)) < 0.05);
    assert.ok(Math.abs(centroid - f) < 0.1);
  }
  assert.deepEqual(describe(spectrum(tones(), 100), rate), {
    peaks: [],
    centroid: null,
  });
});
test('pooled pixels retain a transient at every frame position', () => {
  for (let frame = 0; frame < 10; frame++) {
    const levels = new Float32Array(11 * BINS).fill(-140);
    levels[frame * BINS + 88] = 0;
    const pixels = raster(
      {levels, frames: 11, hop: 10},
      rate,
      {t0: 0, t1: 100, f0: 60, f1: 24000},
      2,
      12,
    );
    assert.equal(Math.max(...pixels), 255);
  }
});
test('every nonempty blend partitions 255 exactly and silent windows stay silent', () => {
  const frames = 20,
    n = frames * SHARE_ROWS;
  for (const powers of [
    [1, 1, 1],
    [1, 0, 1],
    [0, 0, 0],
  ]) {
    const parts = powers.map((p) => ({
      sumP: new Float32Array(n).fill(p),
      sumPG: new Float32Array(n).fill(p),
    }));
    const {share} = blendScales(parts, frames, [1, 2, 1]);
    for (let i = 0; i < n; i++) {
      assert.equal(
        share.reduce((s, a) => s + a[i], 0),
        powers.some(Boolean) ? 255 : 0,
      );
      powers.forEach((p, j) => {
        if (!p) assert.equal(share[j][i], 0);
      });
    }
  }
});
test('two steady tones expose the short-window reassignment bridge', () => {
  const samples = tones(500, 625);
  const {peaks} = describe(spectrum(samples, 8000), rate);
  assert.ok([500, 625].every((f) => peaks.some((p) => Math.abs(p.hz - f) < 1)));
  const fftSize = 8192,
    frames = 160,
    out = new Float32Array((5 * frames * fftSize) / 2);
  for (const winLen of [256, 1024, 2048]) {
    const {count} = analyzeCells({
      samples,
      sampleRate: rate,
      winLen,
      fftSize,
      hop: 32,
      frames,
      tStart: 3000,
      bin0: 1,
      bins: 4095,
      fMin: 60,
      fMax: 24000,
      out,
    });
    let total = 0,
      between = 0;
    for (let j = 0; j < count * 5; j += 5) {
      const f = out[j + 1],
        p = out[j + 2];
      total += p;
      if (f > 525 && f < 600) between += p;
    }
    console.log(winLen, 'samples, 525–600 Hz share', between / total);
    assert.ok(total > 0);
    if (winLen === 2048) assert.ok(between / total < 0.001);
  }
});
test('A4 models have distinct spectral balances and the piano fades', () => {
  const samples = render('timbre');
  assert.ok(samples.every((v) => Math.abs(v) < 1));
  const at = (t) => describe(spectrum(samples, t * rate), rate);
  const bowed = at(0.4),
    piano = at(1.9),
    voice = at(3.4);
  assert.ok(bowed.centroid > piano.centroid + 200);
  assert.ok(piano.peaks[0].db - at(2.6).peaks[0].db > 10);
  assert.ok(Math.abs(voice.peaks[0].hz / voice.peaks[1].hz - 2) < 0.01);
});

test('Filaments measures 47 Hz in the shared 20 Hz view', () => {
  const rec = {samples: tones(47), sampleRate: rate};
  const bass = scalesFor(rec).at(-1);
  assert.equal(fullSpan(rec).f0, 20);
  assert.equal(bass.fMin, 20);
  const frames = 32,
    bins = 60,
    out = new Float32Array(5 * frames * bins);
  const {count} = analyzeCells({
    ...rec,
    ...bass,
    frames,
    fftSize: bass.winLen * 2,
    tStart: 7000,
    hop: 32,
    bin0: 1,
    bins,
    out,
  });
  let total = 0,
    near = 0;
  for (let i = 0; i < 5 * count; i += 5) {
    total += out[i + 2];
    if (Math.abs(out[i + 1] - 47) < 0.5) near += out[i + 2];
  }
  assert.ok(total > 0 && near / total > 0.95);
});
test('bass handoff preserves coverage at different rates and take lengths', () => {
  for (const sampleRate of [44100, 48000, 96000]) {
    for (const length of [4096, 96000]) {
      const bands = scalesFor({sampleRate, samples: {length}});
      const frames = 8;
      const parts = bands.map(() => ({
        sumP: new Float32Array(frames * SHARE_ROWS).fill(1),
        sumPG: new Float32Array(frames * SHARE_ROWS).fill(1),
      }));
      const {share} = blendScales(
        parts,
        frames,
        bands.map((b) => b.weight),
        bands,
        sampleRate,
      );
      for (let f = 20; f < sampleRate / 2; f *= 1.05) {
        const row = Math.round(Math.sqrt(f) * rowScaleFor(sampleRate));
        assert.equal(
          share.reduce((sum, v) => sum + v[row], 0),
          255,
        );
        if (f < 60) assert.equal(share.at(-1)[row], 255);
      }
    }
  }
});
test('effect presets produce finite, unclipped audio', () => {
  for (const id of ['bells', 'laser', 'kick']) {
    const x = render(id);
    assert.ok(x.some((v) => Math.abs(v) > 0.1));
    assert.ok(x.every((v) => Math.abs(v) < 1));
  }
});
