// Simple stellar populations per unit initial mass. Integrate once, then
// interpolate in log age and log metallicity on the GPU. The stellar tracks
// and optical bands here are approximations, not a stellar atmosphere grid.
export const AGES = 256;
export const METALS = 13;
export const MAX_AGE = 20000; // Myr
// [Z/H] from -1.2 to +0.3, with the Sun at row 10.
export const metalByte = (dex) =>
  Math.round(255 * Math.max(0, Math.min(1, (dex + 1.2) / 1.5)));

// Raiteri, Villata & Navarro (1996), total lifetime in Myr.
export function lifetime(m, dex) {
  const z = Math.log10(0.014) + dex;
  const x = Math.log10(m);
  const a = 10.13 + 0.07547 * z - 0.008084 * z * z;
  const b = -4.424 - 0.7939 * z - 0.1187 * z * z;
  const c = 1.262 + 0.3385 * z + 0.05417 * z * z;
  return 10 ** (a + x * (b + x * c) - 6);
}

// Sample the Planck spectrum per unit bolometric power, in three bands
// relative to a 6500 K reference. Fourth channel counts ionizing photons
// above 13.6 eV via the exponential series for integral x²/(exp(x)-1).
function spectrum(t) {
  const band = (nm) => {
    const k = 1.43878e7 / nm;
    return ((6500 / t) ** 4 * Math.expm1(k / 6500)) / Math.expm1(k / t);
  };
  const x = 157821 / t;
  let q = 0;
  for (let n = 1; n <= 5; n++)
    q += (Math.exp(-n * x) * (x * x + (2 * x) / n + 2 / (n * n))) / n;
  return [band(660), band(550), band(440), q / t];
}

export function populationTable() {
  const data = new Float32Array(METALS * AGES * 4);
  const ages = Array.from(
    {length: AGES},
    (_, i) => MAX_AGE ** (i / (AGES - 1)),
  );
  for (let row = 0; row < METALS; row++) {
    const dex = -1.2 + (1.5 * row) / (METALS - 1);
    // Kroupa IMF, continuous across 0.5 solar masses. Logarithmic bins
    // contribute m*dN/dm. The common normalization cancels below.
    const bins = 1536;
    for (let i = 0; i < bins; i++) {
      const m = 0.08 * (100 / 0.08) ** ((i + 0.5) / bins);
      const count = m < 0.5 ? m ** -0.3 : 0.5 * m ** -1.3;
      const end = lifetime(m, dex);
      // Continuous broken power law for main-sequence luminosity.
      const lum =
        m < 0.5
          ? 0.5 ** 1.7 * m ** 2.3
          : m < 2
            ? m ** 4
            : m < 20
              ? 16 * (m / 2) ** 3.5
              : 16 * 10 ** 3.5 * (m / 20) ** 1.65;
      const t = Math.min(
        48000,
        Math.max(
          2600,
          5772 * m ** (m < 1 ? 0.35 : 0.52) * 10 ** (-0.055 * dex),
        ),
      );
      const ms = spectrum(t);
      // Approximate the brief cool luminous phase near turnoff. Reduce
      // its duration and contrast for massive stars. Average over each
      // age interval so individual mass bins never blink on and off.
      const giantFraction = 0.095 / (1 + m / 4);
      const turn = end * (1 - giantFraction);
      const giant = spectrum((3900 + 550 / (1 + m)) * 10 ** (-0.06 * dex));
      const boost = 1 + 22 / (1 + (m / 2) ** 2);
      for (let j = 0; j < AGES; j++) {
        const a = j ? (ages[j - 1] + ages[j]) / 2 : 0;
        if (a >= end) break;
        const b = j + 1 < AGES ? (ages[j] + ages[j + 1]) / 2 : MAX_AGE;
        const live = Math.max(0, Math.min(b, turn) - a) / (b - a);
        const evolved = (Math.min(b, end) - a) / (b - a) - live;
        const offset = 4 * (row * AGES + j);
        for (let k = 0; k < 4; k++)
          data[offset + k] +=
            count * lum * (live * ms[k] + evolved * boost * giant[k]);
      }
    }
  }
  // Solar metallicity at 5 Gyr sets the optical scale. Normalize ionizing
  // photons separately to the same population at 1 Myr.
  const solar = 10 * AGES * 4;
  const green =
    data[
      solar +
        4 * Math.round((Math.log(5000) / Math.log(MAX_AGE)) * (AGES - 1)) +
        1
    ];
  const ion = data[solar + 3];
  for (let i = 0; i < data.length; i++) data[i] /= i % 4 === 3 ? ion : green;
  return data;
}
