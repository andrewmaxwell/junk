// Test signals whose right answer is known exactly.
//
// Each one is a formula, so the picture can be checked against the truth rather
// than against the last build: `partials(t)` is every frequency the signal
// contains at `t` seconds, and `clicks` the instants of its impulses. `make.mjs`
// renders them to `<name>.wav` beside this file, and the page reads this module
// to know what a loaded `signals/<name>.wav` ought to look like — see
// `probe.js`.
//
// Every signal carries the same faint white noise, about -66 dBFS. A real
// recording always has a floor, and the exposure is measured against it; pure
// digital silence would leave the calibration nothing to stand on.

export const SAMPLE_RATE = 48000;

const NOISE = 0.0005;
const TAU = 2 * Math.PI;

const sum = (fs, amp) => (t) =>
  fs.reduce((s, f) => s + Math.sin(TAU * f * t), 0) * amp;

const HARMONICS = Array.from({length: 12}, (_, k) => 180 * (k + 1));

const CLICK_TIMES = Array.from({length: 8}, (_, k) => 0.125 + 0.25 * k);

// The demo: what the page opens with. Not a test so much as something worth
// looking at, built from what the picture is good at — a voice-like harmonic
// series with a melodic contour and vibrato, sung as two vowels whose formants
// light different harmonics; two bird-like trills of fast falling whistles;
// and two clicks. Its partials are known exactly all the same.

// Pitch: a slow rise and fall between 110 and 190 Hz, with 5.5 Hz vibrato.
const f0 = (t) =>
  150 + 40 * Math.sin(TAU * 0.2 * t) + 3 * Math.sin(TAU * 5.5 * t);
const phase0 = (t) =>
  150 * t -
  (40 / (TAU * 0.2)) * Math.cos(TAU * 0.2 * t) -
  (3 / (TAU * 5.5)) * Math.cos(TAU * 5.5 * t);

// Two vowels, each a span of time and its formants: [centre Hz, width Hz, gain].
const VOWELS = [
  {
    from: 0.15,
    to: 1.75,
    formants: [
      [700, 130, 1],
      [1200, 160, 0.6],
      [2600, 260, 0.25],
      [3500, 300, 0.12],
    ],
  },
  {
    from: 2.05,
    to: 3.75,
    formants: [
      [300, 90, 1],
      [2300, 220, 0.5],
      [3000, 280, 0.3],
      [3700, 300, 0.12],
    ],
  },
];

const HARMONIC_MAX = 8000;

// Raised-cosine edges, so a vowel starts and stops without a click.
function gate(t, from, to, edge = 0.06) {
  if (t <= from || t >= to) return 0;
  const a = Math.min(1, (t - from) / edge, (to - t) / edge);
  return 0.5 - 0.5 * Math.cos(Math.PI * a);
}

function voiced(t) {
  const v = VOWELS.find((w) => t > w.from && t < w.to);
  return v ? {v, g: gate(t, v.from, v.to)} : null;
}

// Falling whistles, 7 kHz to 3.5 kHz in 60 ms, exponentially.
const CHIRP_LEN = 0.06;
const CHIRP_F0 = 7000;
const CHIRP_F1 = 3500;
const CHIRP_AT = [0.45, 0.58, 0.71, 2.55, 2.68];
const CHIRP_K = Math.log(CHIRP_F1 / CHIRP_F0);

const chirpAt = (t) => CHIRP_AT.find((c) => t >= c && t < c + CHIRP_LEN);
const chirpF = (tau) => CHIRP_F0 * Math.exp((CHIRP_K * tau) / CHIRP_LEN);

const DEMO_CLICKS = [1.9, 3.9];

// Three deliberately simple additive models, A4 in each 1.5 s slot.
// Generate the comparison in memory so a change never leaves a stale WAV.
function partialsA(t) {
  const slot = Math.floor(t / 1.5);
  const u = t - 1.5 * slot;
  if (u < 0.08 || u >= 1.42) return [];
  const vibrato = [4.5, 0, 6][slot] * Math.sin(TAU * [5.8, 0, 4.8][slot] * u);
  return Array.from({length: [24, 16, 12][slot]}, (_, i) => {
    const k = i + 1;
    return slot === 1
      ? 440 * k * Math.sqrt(1 + 0.00032 * (k * k - 1))
      : (440 + vibrato) * k;
  });
}

const components = [24, 16, 12].map((length, slot) =>
  Array.from({length}, (_, i) => {
    const k = i + 1;
    const f = 440 * k;
    const gain = [
      (1 + 0.48 * Math.sin(1.8 * k)) / k ** 0.88,
      1 / k ** 0.85,
      (0.4 +
        2 * Math.exp(-(((f - 870) / 180) ** 2)) +
        1.4 * Math.exp(-(((f - 2630) / 270) ** 2))) /
        k ** 1.3,
    ][slot];
    return {
      k,
      gain,
      frequency: slot === 1 ? f * Math.sqrt(1 + 0.00032 * (k * k - 1)) : f,
    };
  }),
);

function timbre(t) {
  const slot = Math.floor(t / 1.5);
  const u = t - 1.5 * slot;
  const g = gate(u, 0.08, 1.42, [0.14, 0.004, 0.1][slot]);
  if (!g) return 0;
  const omega = TAU * [5.8, 1, 4.8][slot];
  const phaseOffset = (-[4.5, 0, 6][slot] * Math.cos(omega * u)) / omega;
  let sum = 0;
  for (const {k, gain, frequency} of components[slot]) {
    const decay = slot === 1 ? Math.exp(-(u - 0.08) * (1.9 + 0.7 * k)) : 1;
    sum +=
      gain *
      decay *
      Math.sin(TAU * (frequency * u + k * phaseOffset) + 0.73 * k * k);
  }
  return 0.195 * g * sum;
}

// Inharmonic bell modes, a falling drum pitch, and overlapping sweeps.
// Integrate the instantaneous pitch so the phase follows the named curve.
const bellModes = [1, 2.32, 4.25, 6.63, 9.38];
const bells = [330, 494, 659];
const kickHz = (t) => 38 + 150 * Math.exp(-36 * t);
const laserHz = (t) => 180 + 5700 * Math.exp(-8 * t);
export const SIGNALS = {
  bells: {
    seconds: 4,
    wave: (t) =>
      bells.reduce((sum, f, i) => {
        const u = t - 0.15 - 0.57 * i;
        if (u < 0) return sum;
        return (
          sum +
          0.25 *
            (1 - Math.exp(-500 * u)) *
            bellModes.reduce(
              (v, m, k) =>
                v +
                (Math.sin(TAU * f * m * u) * Math.exp(-(1.6 + k * 0.8) * u)) /
                  (1 + k),
              0,
            )
        );
      }, 0),
    partials: (t) =>
      bells.flatMap((f, i) =>
        t >= 0.15 + 0.57 * i ? bellModes.map((m) => m * f) : [],
      ),
  },
  kick: {
    seconds: 3,
    wave: (t) => {
      const u = (t % 1) - 0.1;
      if (u < 0) return 0;
      return (
        0.85 *
        Math.sin(TAU * (38 * u + (150 / 36) * (1 - Math.exp(-36 * u)))) *
        Math.exp(-8 * u)
      );
    },
    partials: (t) => (t % 1 >= 0.1 ? [kickHz((t % 1) - 0.1)] : []),
  },
  laser: {
    seconds: 2.5,
    wave: (t) =>
      [0.12, 0.45, 0.73, 1.38].reduce((sum, start) => {
        const u = t - start;
        return u < 0
          ? sum
          : sum +
              0.32 *
                (1 - Math.exp(-250 * u)) *
                Math.exp(-5 * u) *
                Math.sin(TAU * (180 * u + (5700 / 8) * (1 - Math.exp(-8 * u))));
      }, 0),
    partials: (t) =>
      [0.12, 0.45, 0.73, 1.38]
        .filter((start) => t >= start)
        .map((start) => laserHz(t - start)),
  },

  timbre: {seconds: 4.5, wave: timbre, partials: partialsA},
  demo: {
    seconds: 4,
    wave: (t) => {
      let out = 0;

      const on = voiced(t);

      if (on) {
        const f = f0(t);
        const ph = TAU * phase0(t);

        for (let k = 1; k * f < HARMONIC_MAX; k++) {
          const fk = k * f;
          const env = on.v.formants.reduce(
            (s, [c, w, g]) => s + g * Math.exp(-(((fk - c) / w) ** 2)),
            0.03,
          );
          out += (env / Math.sqrt(k)) * Math.sin(k * ph);
        }

        out *= 0.16 * on.g;
      }

      const c = chirpAt(t);

      if (c !== undefined) {
        const tau = t - c;
        const ph =
          (TAU *
            CHIRP_F0 *
            CHIRP_LEN *
            (Math.exp((CHIRP_K * tau) / CHIRP_LEN) - 1)) /
          CHIRP_K;
        out += 0.15 * Math.sin(Math.PI * (tau / CHIRP_LEN)) ** 2 * Math.sin(ph);
      }

      if (DEMO_CLICKS.some((k) => Math.abs(t - k) < 0.5 / SAMPLE_RATE)) {
        out += 0.6;
      }

      return out;
    },
    partials: (t) => {
      const out = [];
      if (voiced(t)) {
        const f = f0(t);
        for (let k = 1; k * f < HARMONIC_MAX; k++) out.push(k * f);
      }
      const c = chirpAt(t);
      if (c !== undefined) out.push(chirpF(t - c));
      return out;
    },
  },

  // Three steady tones, far apart: the simplest case there is.
  tones: {
    seconds: 2,
    wave: sum([440, 1000, 3000], 0.15),
    partials: () => [440, 1000, 3000],
  },

  // A harmonic stack at a low voice's pitch, amplitudes 1/k — a sawtooth, so
  // it also has a sharp edge once per period.
  harmonics: {
    seconds: 2,
    wave: (t) =>
      HARMONICS.reduce((s, f, k) => s + Math.sin(TAU * f * t) / (k + 1), 0) *
      0.1,
    partials: () => HARMONICS,
  },

  // Two tones 50 Hz apart, inside one main lobe of the base window: the case
  // reassignment draws as looping filaments, and the long window should part.
  close: {
    seconds: 2,
    wave: sum([1000, 1050], 0.15),
    partials: () => [1000, 1050],
  },

  // A linear sweep, 200 Hz to 4 kHz over two seconds: 1.9 kHz/s.
  chirp: {
    seconds: 2,
    wave: (t) => 0.25 * Math.sin(TAU * (200 * t + 950 * t * t)),
    partials: (t) => [200 + 1900 * t],
  },

  // 600 Hz with ±30 Hz of vibrato at 5 Hz: a ridge that keeps changing
  // direction, which is what the coherence and support gates have to follow.
  vibrato: {
    seconds: 2,
    wave: (t) =>
      0.25 *
      Math.sin(TAU * (600 * t - (30 / (TAU * 5)) * Math.cos(TAU * 5 * t))),
    partials: (t) => [600 + 30 * Math.sin(TAU * 5 * t)],
  },

  // Single-sample impulses four times a second: vertical lines, and nothing else.
  clicks: {
    seconds: 2,
    wave: (t) =>
      CLICK_TIMES.some((c) => Math.abs(t - c) < 0.5 / SAMPLE_RATE) ? 0.5 : 0,
    partials: () => [],
    clicks: CLICK_TIMES,
  },

  // White noise alone. There is no structure to find; whatever the picture
  // calls coherent here is the analysis talking.
  noise: {
    seconds: 2,
    wave: () => 0,
    partials: () => [],
    noise: 0.05,
  },
};

// The samples, deterministic: the noise comes from a fixed seed.
export function render(name) {
  const sig = SIGNALS[name];
  const n = Math.round(sig.seconds * SAMPLE_RATE);
  const out = new Float32Array(n);

  let seed = 12345;
  const noise = sig.noise ?? NOISE;

  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i] = sig.wave(i / SAMPLE_RATE) + noise * (2 * (seed / 2147483647) - 1);
  }

  return out;
}
