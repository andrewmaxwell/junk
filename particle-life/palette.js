// Colors for n kinds of particles, as linear-light rgb.

const oklchToLinear = (l, c, h) => {
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((v) => Math.max(0, Math.min(1, v)));
};

/**
 * Hues evenly spaced as the eye sees them (OKLCH), starting at coral, with
 * every other one lighter, so that neighbors are easy to tell apart.
 */
export const palette = (n) =>
  Array.from({length: n}, (_, i) =>
    oklchToLinear(
      i % 2 ? 0.8 : 0.66,
      i % 2 ? 0.15 : 0.21,
      ((25 + (360 * i) / n) * Math.PI) / 180,
    ),
  );

export const css = (rgb) =>
  `rgb(${rgb
    .map((v) =>
      Math.round(
        255 * (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
      ),
    )
    .join(',')})`;
