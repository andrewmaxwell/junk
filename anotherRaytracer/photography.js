// Exposure offsets are relative to the scene's own meter reading.
export const looks = {
  natural: {
    exposure: 0,
    contrast: 1.1,
    saturation: 1,
    vignette: 0.3,
    grain: 0.002,
  },
  neutral: {exposure: 0, contrast: 1, saturation: 0.9, vignette: 0, grain: 0},
  cinematic: {
    exposure: -0.3,
    contrast: 1.15,
    saturation: 0.85,
    vignette: 0.65,
    grain: 0.006,
  },
  punchy: {
    exposure: 0,
    contrast: 1.25,
    saturation: 1.15,
    vignette: 0.4,
    grain: 0.002,
  },
  'high-key studio': {
    exposure: 0.8,
    contrast: 0.95,
    saturation: 0.95,
    vignette: 0,
    grain: 0,
  },
  'low-key studio': {
    exposure: -0.8,
    contrast: 1.2,
    saturation: 1,
    vignette: 0.55,
    grain: 0,
  },
};

// Approximate the illuminant's chromaticity along the Planckian locus.
// Convert xyY to linear sRGB and adapt each channel relative to 6500 K.
/** @param {number} kelvin */
function illuminant(kelvin) {
  const t = 1000 / kelvin;
  const x =
    kelvin < 4000
      ? -0.2661239 * t ** 3 - 0.234358 * t * t + 0.8776956 * t + 0.17991
      : -3.0258469 * t ** 3 + 2.1070379 * t * t + 0.2226347 * t + 0.24039;
  const y =
    kelvin < 2222
      ? -1.1063814 * x ** 3 - 1.3481102 * x * x + 2.18555832 * x - 0.20219683
      : kelvin < 4000
        ? -0.9549476 * x ** 3 - 1.37418593 * x * x + 2.09137015 * x - 0.16748867
        : 3.081758 * x ** 3 - 5.8733867 * x * x + 3.75112997 * x - 0.37001483;
  const X = x / y,
    Z = (1 - x - y) / y;
  return [
    3.2406 * X - 1.5372 - 0.4986 * Z,
    -0.9689 * X + 1.8758 + 0.0415 * Z,
    0.0557 * X - 0.204 + 1.057 * Z,
  ];
}
const reference = illuminant(6500);
/** @param {number} kelvin @param {number} tint */
export function whiteBalance(kelvin, tint) {
  const source = illuminant(Math.max(2000, Math.min(12000, kelvin)));
  const gains = reference.map((c, i) => c / Math.max(0.05, source[i]));
  gains[1] *= 2 ** -tint;
  const y = 0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2];
  return gains.map((c) => c / y);
}
