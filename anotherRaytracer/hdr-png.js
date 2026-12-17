import {linear} from './half-srgb.js';

const white = 203; // nits at linear 1
/** SMPTE ST 2084 inverse EOTF, full-range 16-bit code. @param {number} value */
function pq(value) {
  const p = Math.min(1, (value * white) / 10000) ** (2610 / 16384);
  return Math.round(
    65535 *
      ((3424 / 4096 + (2413 / 128) * p) / (1 + (2392 / 128) * p)) **
        (2523 / 32),
  );
}

const crcTable = Uint32Array.from({length: 256}, (_, i) => {
  for (let k = 0; k < 8; k++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});

/** @param {string} name @param {Uint8Array} payload */
function chunk(name, payload = new Uint8Array()) {
  const bytes = new Uint8Array(12 + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, payload.length);
  bytes.set(new TextEncoder().encode(name), 4);
  bytes.set(payload, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < bytes.length - 4; i++)
    crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  view.setUint32(bytes.length - 4, ~crc);
  return bytes;
}

/** @param {Uint16Array} pixels RGBA16F, including WebGPU row padding
 * @param {number} width @param {number} height @param {number} bytesPerRow */
export async function hdrPng(pixels, width, height, bytesPerRow) {
  const header = new Uint8Array(13);
  const fields = new DataView(header.buffer);
  fields.setUint32(0, width);
  fields.setUint32(4, height);
  header.set([16, 2], 8);
  const raw = new Uint8Array((6 * width + 1) * height);
  const out = new DataView(raw.buffer);
  let offset = 0,
    peak = 0,
    total = 0;
  for (let y = 0; y < height; y++) {
    offset++; // PNG filter 0
    let i = (y * bytesPerRow) / 2;
    for (let x = 0; x < width; x++, i += 4) {
      const r = linear[pixels[i]],
        g = linear[pixels[i + 1]],
        b = linear[pixels[i + 2]];
      // Linear sRGB to linear Rec.2020, both D65.
      const red = 0.627404 * r + 0.329283 * g + 0.043313 * b;
      const green = 0.069097 * r + 0.91954 * g + 0.011363 * b;
      const blue = 0.016391 * r + 0.088013 * g + 0.895596 * b;
      out.setUint16(offset, pq(red));
      out.setUint16(offset + 2, pq(green));
      out.setUint16(offset + 4, pq(blue));
      offset += 6;
      const nits = white * (0.2627 * red + 0.678 * green + 0.0593 * blue);
      total += nits;
      peak = Math.max(peak, nits);
    }
  }
  const light = new Uint8Array(8);
  const levels = new DataView(light.buffer);
  levels.setUint32(0, Math.round(peak * 10000));
  levels.setUint32(4, Math.round((total * 10000) / (width * height)));
  const stream = new Blob([raw])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return new Blob(
    [
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('cICP', new Uint8Array([9, 16, 0, 1])),
      chunk('cLLI', light),
      chunk('IDAT', compressed),
      chunk('IEND'),
    ],
    {type: 'image/png'},
  );
}
