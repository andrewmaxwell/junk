// Loads the maps and builds their columns away from the main thread, so
// switching maps never holds up a frame. It keeps the decoded maps; the page
// gets finished columns, and asks for the value under the pointer.
//
// Requests are {id, type, ...}, answered by {id, result} or {id, error}.
import {
  NO_VALUE,
  blocks,
  columnData,
  powerPyramid,
  quantile,
  ranked,
  shareBelow,
} from './columns.js';

// The open-window maps keep their value in R (`noData` off land); the others
// are 16-bit, high byte in R and low in G (65535 off land). Either way a map
// decodes to one number per cell, NO_VALUE off land. One with `sources`
// keeps, in blue, which census or survey each cell's figure comes from; one
// that's `tinted`, the number that sets its color.
// Each file is decoded once; the cache holds the promise, so two requests at
// once share one download.
const decoded = new Map();
function load(file) {
  const {dated} = file;
  const name = dated?.name ?? file.name;
  if (!decoded.has(name)) {
    const loading = decode(dated ? {...file, name: dated.of} : file);
    loading.catch(() => decoded.delete(name)); // so it can be retried
    decoded.set(name, loading);
  }
  return decoded.get(name);
}
// A dated map's file is the whole of it, and turnTo makes any one of its years.
async function decode({name, width, height, noData, sources, tinted, dated}) {
  const response = await fetch(new URL(`data/${name}.png`, import.meta.url));
  if (!response.ok) throw new Error(`${name}.png: ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  const c = new OffscreenCanvas(width, height).getContext('2d', {
    willReadFrequently: true,
  });
  c.drawImage(bitmap, 0, 0);
  const rgba = c.getImageData(0, 0, width, height).data;
  const values = new Uint16Array(width * height);
  const source = sources || tinted ? new Uint8Array(width * height) : null;
  for (let i = 0; i < values.length; i++) {
    const r = rgba[i * 4];
    if (noData === undefined) values[i] = (r << 8) | rgba[i * 4 + 1];
    else values[i] = r === noData ? NO_VALUE : r;
    if (source) source[i] = rgba[i * 4 + 2];
  }
  const map = {values, source, width, height};
  return dated ? {...map, years: await readYears(dated, values)} : map;
}

// When each earthquake struck (see build/quakes.py), and the map as it stood
// at the end of one year: `values`, up to and including years[at], and `news`,
// that year's own. Starts at the end of the last.
async function readYears({name, counts}, all) {
  const response = await fetch(new URL(`data/${name}.bin`, import.meta.url));
  if (!response.ok) throw new Error(`${name}.bin: ${response.status}`);
  const unzipped = response.body.pipeThrough(new DecompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(unzipped).arrayBuffer());
  const n = bytes.length / 3;
  let i = 0;
  const years = counts.map((count) => {
    const keys = new Uint32Array(count);
    let key = 0;
    for (let j = 0; j < count; j++, i++) {
      key += bytes[i] | (bytes[n + i] << 8) | (bytes[2 * n + i] << 16);
      keys[j] = key;
    }
    return keys;
  });
  return {
    years,
    at: counts.length - 1,
    values: all.slice(),
    news: new Uint16Array(all.length),
  };
}
// Winds a dated map forward or back to its file's year, by adding or taking
// away the years between. Any other map is as it is.
function turnTo(map, {dated}) {
  if (!dated) return map;
  const {years: state} = map;
  const {years, values, news} = state;
  for (const key of years[state.at]) news[key >> 1] = 0;
  while (state.at > dated.index)
    for (const key of years[state.at--])
      if (!--values[key >> 1]) values[key >> 1] = key & 1 ? 0 : NO_VALUE;
  while (state.at < dated.index)
    for (const key of years[++state.at])
      values[key >> 1] =
        values[key >> 1] === NO_VALUE ? 1 : values[key >> 1] + 1;
  for (const key of years[state.at]) news[key >> 1]++;
  return {...map, values, news};
}

let inView = null; // the last build's blocks by value, for maps that rank them

async function build({file, weights, spec, cell, main, detail, places, reach}) {
  const people = weights && (await load(weights)).values;
  const map = turnTo(await load(file), file);
  const columns = blocks(map, main, spec, people, map.source, map.news);
  inView = spec.fit || people ? ranked(columns) : null;

  // Fitted, the floor and top are the view's 5th and 99.5th percentiles,
  // set before the columns are shaped from them. A map with a two-sided
  // ramp (`centered`) instead puts the view's median in the middle, as far
  // (on its scale) from the floor as from the top, so its neutral color
  // means typical for what's in view. Only its colors follow the view: its
  // heights stay on the map's own scale, so they don't jump.
  let fitMid = null;
  let colorRange = spec.colors ?? null;
  if (spec.fit && inView.values.length) {
    const at = (q) => quantile(inView, q);
    if (spec.centered) {
      fitMid = at(0.5);
      const spread = Math.max(
        fitMid / Math.max(at(0.05), 1),
        at(0.95) / fitMid,
      );
      const low = Math.round(fitMid / spread);
      colorRange = {low, high: Math.max(Math.round(fitMid * spread), low + 1)};
    } else {
      spec.low = Math.round(at(0.05));
      spec.high = Math.max(Math.round(at(0.995)), spec.low + 1);
    }
  }

  const finish = ({values, tint, fresh}, size, w, h) => {
    const made = columnData(values, size, spec, colorRange, tint, fresh);
    return {...made, width: w, height: h};
  };
  const built = finish(columns, main.block * cell, main.w, main.h);
  let fine = null;
  if (detail) {
    // The main grid's cells under the detail grid stand empty.
    for (let y = detail.y; y < detail.y + detail.h; y++)
      for (let x = detail.x; x < detail.x + detail.w; x++)
        built.data[((y - main.y) * main.w + x - main.x) * 4 + 3] = 0;
    const window = {
      block: detail.block,
      x: detail.x * detail.scale,
      y: detail.y * detail.scale,
      w: detail.w * detail.scale,
      h: detail.h * detail.scale,
    };
    const inside = blocks(map, window, spec, people, map.source, map.news);
    fine = finish(inside, detail.block * cell, window.w, window.h);
  }
  if (spec.glows) {
    for (const g of [built, fine])
      if (g) g.power = powerPyramid(g.data, g.width, g.height);
  }

  // Each labelled place's cell: its own (or, for a coastal city whose cell is
  // sea, the nearest on land), or the highest within `peak` cells, for maps
  // so spiky that a city's own cell often misses its middle.
  const found = places.map(({x: cx, y: cy, peak}) => {
    let best = -Infinity;
    let at = {x: cx, y: cy};
    const r = peak || reach;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const v = map.values[(cy + dy) * map.width + cx + dx];
        const far = dx * dx + dy * dy;
        if (v === NO_VALUE || (peak && far > r * r)) continue;
        const score = peak ? v : -far;
        if (score > best) {
          best = score;
          at = {x: cx + dx, y: cy + dy};
        }
      }
    }
    return {...at, value: map.values[at.y * map.width + at.x]};
  });
  const {low, high} = spec;
  return {main: built, fine, places: found, low, high, colorRange, fitMid};
}

// One cell's value, where its figure comes from (an index into the map's
// sources), and the share of what's in view below it.
async function valueAt({file, x, y}) {
  const {values, source, width, news} = turnTo(await load(file), file);
  const value = values[y * width + x];
  return {
    value,
    news: news?.[y * width + x],
    source: source?.[y * width + x],
    below: inView?.total ? shareBelow(inView, value) : null,
  };
}

const handlers = {
  build,
  valueAt,
  preload: ({file}) => load(file).then(() => 0),
};
onmessage = async ({data: {id, type, ...request}}) => {
  try {
    const result = await handlers[type](request);
    const buffers = [result.main, result.fine].flatMap((g) =>
      g ? [g.data.buffer, ...(g.power ?? []).map((l) => l.data.buffer)] : [],
    );
    postMessage({id, result}, buffers);
  } catch (error) {
    postMessage({id, error: String(error)});
  }
};
