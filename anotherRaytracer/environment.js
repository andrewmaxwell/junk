// Linear latitude-longitude radiance. The fourth component stores a
// conditional column CDF. An extra row entry per latitude follows the image
// with the marginal CDF, keeping small probabilities representable in f32.
/** @typedef {{width:number,height:number,data:Float32Array}} Environment */
export const environments = new Map();

/** Normalize to unit spherical mean luminance, so EV works across maps.
 * @type {(width:number,height:number,data:Float32Array)=>Environment} */
export function prepareEnvironment(width, height, data) {
  const n = width * height;
  let integral = 0;
  for (let y = 0; y < height; y++) {
    const area =
      Math.cos((Math.PI * y) / height) - Math.cos((Math.PI * (y + 1)) / height);
    let sum = 0;
    for (let i = 4 * y * width; i < 4 * (y + 1) * width; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    integral += sum * area;
  }
  const mean = integral / (2 * width);
  if (!(mean > 0 && Number.isFinite(mean)))
    throw Error('Empty or invalid HDR map');
  let total = 0;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      for (let c = 0; c < 3; c++) data[i + c] /= mean;
      // A little uniform sampling covers dark texels beside bright ones.
      sum +=
        0.02 + 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      data[i + 3] = sum;
    }
    for (let x = 0; x < width; x++)
      data[4 * (y * width + x) + 3] /= Math.fround(sum);
    total +=
      sum *
      (Math.cos((Math.PI * y) / height) -
        Math.cos((Math.PI * (y + 1)) / height));
    data[4 * (n + y) + 3] = total;
  }
  for (let y = 0; y < height; y++) data[4 * (n + y) + 3] /= Math.fround(total);
  return {width, height, data};
}

/** Original virtual light rigs. Azimuth, elevation, half widths,
 * then linear RGB radiance. Project onto tangent planes for straight edges. */
const rigs = {
  studio: [
    [144, 42, 0.63, 0.42, 24, 21, 18],
    [-32, 24, 0.12, 0.75, 23, 29, 39],
    [-148, 15, 0.065, 0.65, 48, 32, 18],
    [58, 12, 0.65, 0.55, 1.2, 1.32, 1.55],
  ],
  loft: [
    [172, 23, 0.72, 0.64, 20, 24, 31],
    [30, 38, 0.86, 0.56, 3.7, 2.6, 1.7],
    [-67, 72, 0.4, 0.16, 6, 7, 8],
  ],
  dusk: [
    [-128, 8, 0.018, 0.018, 1800, 730, 235],
    [-128, 8, 0.16, 0.09, 9, 3, 0.95],
  ],
};

/** @type {(name:string)=>Environment|null} */
export function environmentMap(name) {
  if (environments.has(name)) return environments.get(name);
  if (!Object.hasOwn(rigs, name)) return null;
  const width = 1024,
    height = 512;
  const data = new Float32Array(4 * (width + 1) * height);
  const panels = rigs[/** @type {keyof typeof rigs} */ (name)].map(
    ([a, e, w, h, ...rgb]) => ({
      a: (a * Math.PI) / 180,
      s: Math.sin((e * Math.PI) / 180),
      c: Math.cos((e * Math.PI) / 180),
      w,
      h,
      rgb,
    }),
  );
  for (let y = 0; y < height; y++) {
    const el = Math.PI * (0.5 - (y + 0.5) / height);
    const up = Math.sin(el),
      horizontal = Math.cos(el);
    const glow = Math.exp(-Math.abs(up) * 5);
    const base =
      name === 'dusk'
        ? [0.12 + glow, 0.24 + 0.28 * glow, 0.56 - 0.27 * glow]
        : [0.04, 0.055, 0.085];
    for (let x = 0; x < width; x++) {
      const phi = 2 * Math.PI * ((x + 0.5) / width - 0.5);
      const i = 4 * (y * width + x);
      for (let k = 0; k < 3; k++)
        data[i + k] = base[k] * (up < 0 ? 0.18 : 0.45 + glow);
      for (const p of panels) {
        const f = horizontal * Math.cos(phi - p.a);
        const z = f * p.c + up * p.s;
        if (z <= 0) continue;
        const u = Math.abs((horizontal * Math.sin(phi - p.a)) / (z * p.w));
        const v = Math.abs((up * p.c - f * p.s) / (z * p.h));
        if (Math.max(u, v) >= 1) continue;
        if (
          name === 'loft' &&
          (u < 0.019 || Math.abs(u - 0.5) < 0.019 || v < 0.02)
        )
          continue;
        const gain =
          name === 'dusk'
            ? Math.exp(-2 * (u * u + v * v))
            : 1 - 0.35 * (u * u + v * v);
        for (let k = 0; k < 3; k++) data[i + k] += p.rgb[k] * gain;
      }
    }
  }
  const map = prepareEnvironment(width, height, data);
  environments.set(name, map);
  return map;
}
