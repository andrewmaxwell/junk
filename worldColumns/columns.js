// Turning a map's numbers into columns, as plain functions of arrays: used by
// columnsWorker.js, off the main thread, and the shape functions by main.js.
export const NO_VALUE = 65535; // sea, once a map is decoded

// A value's place between the floor and the top, 0-1, on a log scale for
// maps that ask for one.
export function shapeOf(v, {low, high}, log) {
  const f = log ? Math.log1p : (x) => x;
  const t = (f(v) - f(low)) / (f(high) - f(low));
  return Math.min(Math.max(t, 0), 1);
}
export const heightOf = (t, {height, gamma}) => 0.03 + height * t ** gamma;

// Each block's power mean over a window of the map (the plain average for
// power 1; larger powers lean toward the block's brightest cell), or NaN
// where it's mostly sea.
// Values under `blank` are land without a number (see the household map's
// `empty`): they count as land but not toward the mean, and a block of land
// that's mostly without is -1, so the empty Sahara stays empty zoomed out.
//
// A map with `weights` (people per cell) is a ratio, people per household,
// so a block is its cells' people over their households, not the mean of
// their values: a city cell then counts for its hundred times the homes of
// a farm cell. `mass` is how much each block counts for when ranking them:
// its households, or for other maps its cells.
//
// A `sparse` map counts things that most cells have none of, at sea as well as
// on land. A block shows its busiest cell, so a line of quakes one cell wide
// is as tall from afar as from close up, and stands wherever it has any. Its
// `tint` is the mean of `tints` (which sets its color) over what it counts, and
// `fresh` the share of that which is new (`news`), when playing the years.
export function blocks(
  {values, width},
  {block: size, x: gx0, y: gy0, w, h},
  {power = 1, blank = 0, sparse},
  weights,
  tints,
  news,
) {
  const out = new Float32Array(w * h).fill(NaN);
  const mass = new Float32Array(w * h);
  const tint = sparse && new Float32Array(w * h);
  const fresh = news && new Float32Array(w * h);
  for (let by = 0; by < h; by++) {
    for (let bx = 0; bx < w; bx++) {
      let sum = 0;
      let homes = 0;
      let n = 0;
      let land = 0;
      let most = 0;
      let tinted = 0;
      let recent = 0;
      const x0 = (gx0 + bx) * size;
      const y0 = (gy0 + by) * size;
      for (let y = y0; y < y0 + size; y++) {
        for (let x = x0; x < x0 + size; x++) {
          const i = y * width + x;
          const v = values[i];
          if (v === NO_VALUE) continue;
          land++;
          if (v < blank) continue;
          n++;
          if (sparse) {
            sum += v;
            tinted += v * tints[i];
            if (news) recent += news[i];
            most = Math.max(most, v);
          } else if (weights) {
            const people = Math.max(weights[i], 1); // valued cells are lived in
            sum += people;
            homes += people / v;
          } else sum += power === 1 ? v : v ** power;
        }
      }
      const k = by * w + bx;
      if (most) {
        out[k] = most;
        mass[k] = sum;
        tint[k] = tinted / sum;
        if (news) fresh[k] = recent / sum;
        continue;
      }
      if (land * 2 < size * size) continue;
      if (n * 2 <= land) out[k] = -1;
      else {
        out[k] = weights ? sum / homes : (sum / n) ** (1 / power);
        mass[k] = weights ? homes : n;
      }
    }
  }
  return {values: out, mass, tint, fresh};
}

// Each column's color (linear) and height (in its own cells, `size` wide),
// as the tracer takes them, with the tallest height. The color stands for the
// value, or for `tint` if there is one. With `fresh`, what's new flares and the
// rest dims.
export function columnData(values, size, spec, colorRange, tint, fresh) {
  const {ramp, log, blankColor} = spec;
  const curve = spec.colorCurve ?? spec.gamma * 0.6;
  const data = new Float32Array(values.length * 4);
  let maxH = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (isNaN(v)) continue;
    let height;
    if (v < 0) {
      // Land without a number: the lowest stub, in plain grey.
      data.set(blankColor, i * 4);
      height = heightOf(0, spec);
    } else {
      const t = shapeOf(v, spec, log);
      const c =
        (colorRange ? shapeOf(tint ? tint[i] : v, colorRange, log) : t) **
        curve;
      const x = c * (ramp.length - 1);
      const j = Math.min(Math.floor(x), ramp.length - 2);
      const bright = fresh ? 0.5 + 1.8 * Math.sqrt(fresh[i]) : 1;
      for (let k = 0; k < 3; k++)
        data[i * 4 + k] =
          bright * (ramp[j][k] + (ramp[j + 1][k] - ramp[j][k]) * (x - j));
      height = heightOf(t, spec);
    }
    data[i * 4 + 3] = height / size;
    if (height > maxH) maxH = height;
  }
  return {data, maxH: maxH / size};
}

// The glow's power pyramid (see pickGlow in pathtracer.js): each cell's glow
// brightness (its color squared) times roughly its glowing area, padded to
// powers of two and summed 2x2 up to one cell.
export function powerPyramid(data, width, height) {
  const pow2 = (v) => 2 ** Math.ceil(Math.log2(Math.max(v, 1)));
  let [w, h] = [pow2(width), pow2(height)];
  let level = new Float32Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const top = data[i + 3];
      if (top <= 0) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const glow = 0.2126 * r * r + 0.7152 * g * g + 0.0722 * b * b;
      level[y * w + x] = glow * (1 + 0.8 * top); // sides fade toward the ground
    }
  }
  const levels = [{data: level, width: w, height: h}];
  while (w > 1 || h > 1) {
    const [pw, ph, prev] = [w, h, level];
    [w, h] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
    level = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const cx = x * 2 + (k & 1);
          const cy = y * 2 + (k >> 1);
          if (cx < pw && cy < ph) sum += prev[cy * pw + cx];
        }
        level[y * w + x] = sum;
      }
    }
    levels.push({data: level, width: w, height: h});
  }
  return levels;
}

// The blocks in view sorted by value, with the running total of how much
// they count for (households, on the household map), for the fit and for
// placing a value among them.
export function ranked({values, mass}) {
  const order = [...values.keys()]
    .filter((i) => values[i] >= 0 && mass[i] > 0)
    .sort((a, b) => values[a] - values[b]);
  const below = new Float64Array(order.length);
  let total = 0;
  order.forEach((i, j) => {
    below[j] = total;
    total += mass[i];
  });
  return {values: order.map((i) => values[i]), below, total};
}
// The value with share q of the mass below it.
export function quantile({values, below, total}, q) {
  let [lo, hi] = [0, values.length - 1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (below[mid] <= q * total) lo = mid;
    else hi = mid - 1;
  }
  return values[lo];
}
// The share of the mass in view below a value.
export function shareBelow({values, below, total}, v) {
  let [lo, hi] = [0, values.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return total ? (lo < values.length ? below[lo] : total) / total : 0;
}
