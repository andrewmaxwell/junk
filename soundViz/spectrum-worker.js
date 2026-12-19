import {BINS, spectrum} from './spectrum.js';

// Fixed sample lattice across zooms. Cap storage at ~32 MiB for a 32 s take.
self.onmessage = ({data: {samples, sampleRate}}) => {
  const hop = Math.max(
    Math.round(sampleRate * 0.002),
    Math.ceil(samples.length / 4095),
  );
  const frames = Math.ceil(samples.length / hop) + 1;
  const levels = new Float32Array(frames * BINS);
  for (let i = 0; i < frames; i++)
    spectrum(samples, i * hop, levels.subarray(i * BINS, (i + 1) * BINS));
  self.postMessage({levels, frames, hop}, [levels.buffer]);
};
