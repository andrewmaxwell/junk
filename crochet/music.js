// Quiet guitar for the video, made from scratch so there's nothing to license.
// Each note is a plucked string: a burst of noise going around a loop that
// smooths it a little every time.
import fs from 'fs';

const RATE = 44100;
const BEAT = 60 / 66;

const pluck = (hz, seconds, soft, random) => {
  const loop = RATE / hz - 0.5; // smoothing adds half a sample
  const size = Math.floor(loop);
  const part = loop - size;
  const line = new Float32Array(size + 1);
  let low = 0;
  for (let i = 0; i <= size; i++) {
    low += (random() * 2 - 1 - low) * soft;
    line[i] = low;
  }
  // a pick near the bridge cancels some overtones
  const picked = line.map(
    (v, i) => v - 0.6 * line[(i + Math.floor(size * 0.2)) % (size + 1)],
  );
  // anything left at 0 Hz would go around forever as a rumble
  const mean = picked.reduce((sum, v) => sum + v, 0) / picked.length;
  picked.forEach((v, i) => (picked[i] = v - mean));
  const out = new Float32Array(Math.floor(seconds * RATE));
  let a = 0;
  let last = 0;
  const damp = 0.9985 ** (220 / hz);
  for (let i = 0; i < out.length; i++) {
    const v = picked[a];
    const next = picked[(a + 1) % (size + 1)];
    out[i] = v;
    // reading between two samples keeps it in tune
    const delayed = v * part + next * (1 - part);
    picked[a] = damp * 0.5 * (delayed + last);
    last = delayed;
    a = (a + 1) % (size + 1);
  }
  const fade = Math.floor(0.3 * RATE);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
};

const hz = (note) => 440 * 2 ** ((note - 69) / 12);

// [bass, notes to pick from] in G major, two bars each
const chords = {
  G: [43, [50, 55, 59, 62, 67]],
  Em: [40, [52, 55, 59, 62, 67]],
  C: [48, [52, 55, 60, 62, 67]],
  D: [50, [54, 57, 62, 64, 69]],
  Am: [45, [52, 57, 60, 64, 67]],
  Bm: [47, [54, 59, 62, 66, 69]],
};
const verses = [
  ['G', 'Em', 'C', 'D'],
  ['G', 'Bm', 'C', 'G'],
  ['Em', 'C', 'G', 'D'],
  ['Am', 'Em', 'C', 'D'],
];
const patterns = [
  [0, 2, 3, 2, 4, 2, 3, 2],
  [0, 1, 3, 2, 4, 3, 2, 1],
  [0, 2, 4, 3, 2, 3, 1, 2],
];
const tune = [67, 69, 71, 74, 76, 79];

export const makeMusic = (seconds, file, random) => {
  const length = Math.ceil(seconds * RATE);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const play = (note, time, volume, pan, soft = 0.35, long = 4) => {
    const start = Math.floor(time * RATE);
    const sound = pluck(hz(note), long, soft, random);
    for (let i = 0; i < sound.length && start + i < length; i++) {
      left[start + i] += sound[i] * volume * Math.sqrt(1 - pan);
      right[start + i] += sound[i] * volume * Math.sqrt(pan);
    }
  };
  let time = 0.4;
  let at = 2; // where the tune is in its scale
  for (let bar = 0; time < seconds - 9; bar++) {
    const verse = Math.floor(bar / 8);
    const [bass, notes] =
      chords[verses[verse % verses.length][Math.floor((bar % 8) / 2)]];
    const pattern = patterns[(verse + (bar % 2)) % patterns.length];
    const busy = verse % 3 !== 2; // every third verse is sparser
    play(bass, time, 0.5, 0.45, 0.2, 5);
    pattern.forEach((n, i) => {
      if (!busy && i % 2) return;
      const late = random() * 0.012; // people aren't clocks
      const volume = (i % 4 ? 0.2 : 0.27) * (0.85 + 0.3 * random());
      play(notes[n], time + (i * BEAT) / 2 + late, volume, 0.35 + 0.05 * n);
    });
    // now and then a few notes of tune on top
    if (verse > 0 && bar % 4 < 3)
      for (const beat of [0, 1.5, 3])
        if (random() < 0.62) {
          at = Math.min(Math.max(at + Math.floor(random() * 3) - 1, 0), 5);
          play(tune[at], time + beat * BEAT, 0.24, 0.62, 0.3, 4.5);
        }
    time += 4 * BEAT;
  }
  play(43, time, 0.5, 0.45, 0.2, 7);
  [55, 59, 62, 67].forEach((n, i) =>
    play(n, time + 0.09 * i, 0.25, 0.5, 0.3, 7),
  );

  // a small room: echoes that feed back on themselves
  const room = (dry, delays) => {
    const wet = new Float32Array(length);
    for (const seconds of delays) {
      const d = Math.floor(seconds * RATE);
      const line = new Float32Array(length);
      let low = 0;
      for (let i = 0; i < length; i++) {
        const back = i >= d ? line[i - d] : 0;
        low += (back - low) * 0.45;
        line[i] = dry[i] + 0.78 * low;
        wet[i] += (0.16 * (line[i] - dry[i])) / delays.length;
      }
    }
    return wet;
  };
  const wetLeft = room(left, [0.0297, 0.0371, 0.0411, 0.0533]);
  const wetRight = room(right, [0.0311, 0.0353, 0.0437, 0.0507]);
  let peak = 0;
  for (let i = 0; i < length; i++) {
    left[i] += 4 * wetLeft[i];
    right[i] += 4 * wetRight[i];
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const data = Buffer.alloc(44 + length * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + length * 4, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(length * 4, 40);
  for (let i = 0; i < length; i++) {
    data.writeInt16LE(Math.round((left[i] / peak) * 26000), 44 + i * 4);
    data.writeInt16LE(Math.round((right[i] / peak) * 26000), 46 + i * 4);
  }
  fs.writeFileSync(file, data);
};
