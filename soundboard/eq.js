// Frequency response of X32 EQ bands, using the standard RBJ biquads.
// Close enough for a picture; the board's own curves differ in the details.

const FS = 48000;

const coeffs = ({type, freq, gain, q}) => {
  const A = 10 ** (gain / 40);
  const w = (2 * Math.PI * freq) / FS;
  const c = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const al2 = Math.sin(w) / (2 * Math.SQRT1_2); // shelves and cuts: Q 0.707
  const sq = 2 * Math.sqrt(A) * al2;
  switch (type) {
    case 'PEQ':
    case 'VEQ':
      return [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
    case 'LShv':
      return [
        A * (A + 1 - (A - 1) * c + sq),
        2 * A * (A - 1 - (A + 1) * c),
        A * (A + 1 - (A - 1) * c - sq),
        A + 1 + (A - 1) * c + sq,
        -2 * (A - 1 + (A + 1) * c),
        A + 1 + (A - 1) * c - sq,
      ];
    case 'HShv':
      return [
        A * (A + 1 + (A - 1) * c + sq),
        -2 * A * (A - 1 + (A + 1) * c),
        A * (A + 1 + (A - 1) * c - sq),
        A + 1 - (A - 1) * c + sq,
        2 * (A - 1 - (A + 1) * c),
        A + 1 - (A - 1) * c - sq,
      ];
    case 'LCut':
      return [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al2, -2 * c, 1 - al2];
    case 'HCut':
      return [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al2, -2 * c, 1 - al2];
  }
};

const power = (x0, x1, x2, w) =>
  x0 * x0 +
  x1 * x1 +
  x2 * x2 +
  2 * (x0 * x1 + x1 * x2) * Math.cos(w) +
  2 * x0 * x2 * Math.cos(2 * w);

const bandDb = (band, f) => {
  const [b0, b1, b2, a0, a1, a2] = coeffs(band);
  const w = (2 * Math.PI * f) / FS;
  return 10 * Math.log10(power(b0, b1, b2, w) / power(a0, a1, a2, w));
};

export const eqDb = (bands, f) => bands.reduce((s, b) => s + bandDb(b, f), 0);

// The preamp low cut: a Butterworth high-pass, 12/18/24 dB per octave
export const lowCutDb = (freq, slope, f) =>
  -10 * Math.log10(1 + (freq / f) ** ((2 * slope) / 6));
