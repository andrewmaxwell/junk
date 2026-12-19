import test from 'node:test';
import assert from 'node:assert/strict';
import {render, SAMPLE_RATE as sampleRate, SIGNALS} from './signals/signals.js';
import {HOP, separate} from './separation.js';

const energy = (samples) => samples.reduce((s, x) => s + x * x, 0);
function check(samples, rate = sampleRate) {
  const result = separate({samples, sampleRate: rate});
  const {harmonic, transient, noise} = result;
  let max = 0;
  for (let i = 0; i < samples.length; i++)
    max = Math.max(
      max,
      Math.abs(samples[i] - harmonic[i] - transient[i] - noise[i]),
    );
  assert.ok(max < 1e-6, 'sum of stems must match input including edges');
  return result;
}

test('number twelve sustained harmonics without splitting the tracks', () => {
  const samples = render('harmonics');
  const {tracks, harmonic} = check(samples);
  assert.ok(energy(harmonic) / energy(samples) > 0.99);
  for (let i = 1; i <= 12; i++) {
    const track = tracks.find((t) => t.points[100]?.order === i);
    assert.ok(track && track.points.length > 350);
    assert.ok(Math.abs(track.points[100].hz - 180 * i) < 1);
  }
});

test('a moving tone stays on one track', () => {
  for (const name of ['chirp', 'vibrato']) {
    const {tracks} = check(render(name));
    const track = tracks.find((t) => t.points.length > 350);
    assert.ok(track);
    for (let i = 10; i < track.points.length - 10; i++) {
      const hz = SIGNALS[name].partials(
        ((track.start + i) * HOP) / sampleRate,
      )[0];
      assert.ok(Math.abs(track.points[i].hz - hz) < 2);
    }
  }
});

test('the low fundamental survives close harmonics in the second vowel', () => {
  const {tracks} = check(render('demo'));
  assert.ok(
    tracks.some(
      (t) =>
        t.start < 400 &&
        t.start + t.points.length > 685 &&
        t.points.at(-1).hz < 125,
    ),
  );
});

test('white noise stays residual and isolated impulses stay transient', () => {
  const samples = render('noise');
  const {noise, tracks} = check(samples);
  assert.equal(tracks.length, 0);
  assert.ok(energy(noise) / energy(samples) > 0.98);
  const clicks = render('clicks');
  const {transient} = check(clicks);
  assert.ok(energy(transient) / energy(clicks) > 0.98);
});

test('simultaneous click, tone and noise separate at 48 and 44.1 kHz', () => {
  for (const rate of [48000, 44100]) {
    const random = render('noise').slice(0, rate * 2 - 17);
    const sine = random.map(
      (_, i) => 0.25 * Math.sin((2 * Math.PI * i * 440) / rate),
    );
    const samples = random.map(
      (v, i) => 0.2 * v + sine[i] + (i === rate ? 0.7 : 0),
    );
    const {transient, harmonic, noise} = check(samples, rate);
    assert.ok(Math.abs(transient[rate] - 0.7) < 0.03);
    assert.ok(
      energy(harmonic.map((v, i) => v - sine[i])) / energy(sine) < 0.001,
    );
    assert.ok(energy(noise) / energy(random) > 0.025);
  }
});

test('silence produces no tracks or spurious output', () => {
  const result = check(new Float32Array(4097));
  assert.equal(result.tracks.length, 0);
  for (const key of ['noise', 'transient', 'harmonic'])
    assert.equal(energy(result[key]), 0);
});

test('short falling vowel retains five strong partials during rapid level changes', () => {
  const noise = render('noise');
  const samples = Float32Array.from({length: 24000}, (_, i) => {
    const t = i / sampleRate - 0.05;
    const gain = Math.max(0, Math.min(1, t / 0.014, (0.068 - t) / 0.03));
    let v = 0;
    for (let k = 1; k <= 15; k++) {
      const phase = k * (145 * t - 245 * t * t);
      const amp = (k <= 5 ? 0.018 : 0.004) * (1 + 0.55 * Math.sin(190 * t + k));
      v += amp * Math.sin(2 * Math.PI * phase + k * k);
    }
    return gain * v + 0.105 * noise[i];
  });
  const {tracks, harmonic} = check(samples);
  assert.ok(energy(harmonic) / energy(samples) > 0.7);
  for (let k = 1; k <= 5; k++) {
    const frame = 15,
      t = (frame * HOP) / sampleRate - 0.05;
    const expected = k * (145 - 490 * t);
    assert.ok(
      tracks.some(
        ({points, start}) =>
          points.length >= 10 &&
          Math.abs(points[frame - start]?.hz - expected) < 12,
      ),
      'missing partial ' + k,
    );
  }
});

test('a bass-heavy noise floor is not a persistent harmonic family', () => {
  const samples = render('noise');
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < samples.length; i++)
      samples[i] = samples[i] * 0.075 + samples[i - 1] * 0.925;
  }
  const {harmonic} = check(samples);
  assert.ok(energy(harmonic) / energy(samples) < 0.025);
});

test('closely spaced low harmonics stay together below 80 Hz', () => {
  const samples = Float32Array.from({length: 12000}, (_, i) => {
    const t = i / sampleRate,
      phase = 2 * Math.PI * (79 * t - 24 * t * t);
    return (
      0.01 * Math.sin(phase) +
      0.013 * Math.sin(2 * phase) +
      0.017 * Math.sin(3 * phase)
    );
  });
  const {tracks, harmonic} = check(samples);
  assert.ok(energy(harmonic) / energy(samples) > 0.9);
  for (let k = 1; k <= 3; k++)
    assert.ok(
      tracks.some((t) => t.points.length >= 30 && t.points[20].order === k),
    );
});
