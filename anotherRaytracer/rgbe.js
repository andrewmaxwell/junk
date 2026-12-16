import {prepareEnvironment} from './environment.js';

/** Radiance RGBE panoramas, standard -Y +X scan order. Decode one row at
 * a time and integrate large panoramas into a bounded GPU working set.
 * @param {Uint8Array} bytes */
export function decodeHDR(bytes) {
  let pos = 0;
  function line() {
    const start = pos;
    while (pos < bytes.length && pos < 65536 && bytes[pos] !== 10) pos++;
    if (pos >= 65536 || pos >= bytes.length)
      throw Error('Malformed HDR header');
    return new TextDecoder().decode(bytes.subarray(start, pos++)).trim();
  }
  if (!/^#\?(RADIANCE|RGBE)$/.test(line()))
    throw Error('Expected a Radiance .hdr file');
  let header;
  while ((header = line()))
    if (header.startsWith('FORMAT=') && header !== 'FORMAT=32-bit_rle_rgbe')
      throw Error('Expected RGBE data');
  const match = /^-Y\s+(\d+)\s+\+X\s+(\d+)$/.exec(line());
  if (!match) throw Error('Expected -Y +X scan order');
  const h = Number(match[1]),
    w = Number(match[2]);
  if (!w || !h || w > 16384 || h > 8192)
    throw Error('Unsupported HDR dimensions (up to 16K × 8K)');
  const width = Math.min(2048, w),
    height = Math.min(1024, h);
  const data = new Float32Array(4 * (width + 1) * height);
  const row = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (
      w >= 8 &&
      bytes[pos] === 2 &&
      bytes[pos + 1] === 2 &&
      bytes[pos + 2] < 128
    ) {
      if (bytes[pos + 2] * 256 + bytes[pos + 3] !== w)
        throw Error('Invalid HDR scanline');
      pos += 4;
      for (let c = 0; c < 4; c++) {
        for (let x = 0; x < w; ) {
          const code = bytes[pos++],
            len = code > 128 ? code - 128 : code;
          if (!len || x + len > w) throw Error('Invalid HDR run');
          const value = code > 128 ? bytes[pos++] : 0;
          for (let j = 0; j < len; j++)
            row[4 * x++ + c] = code > 128 ? value : bytes[pos++];
        }
      }
    } else {
      row.set(bytes.subarray(pos, pos + 4 * w));
      pos += 4 * w;
    }
    if (pos > bytes.length) throw Error('Truncated HDR data');
    const weight = Math.sin((Math.PI * (y + 0.5)) / h);
    const start = width * Math.floor((y * height) / h);
    for (let x = 0; x < w; x++) {
      const i = 4 * (start + Math.floor((x * width) / w));
      const e = row[x * 4 + 3],
        scale = e ? weight * 2 ** (e - 136) : 0;
      for (let k = 0; k < 3; k++) data[i + k] += row[4 * x + k] * scale;
      data[i + 3] += weight;
    }
  }
  for (let i = 0; i < 4 * width * height; i += 4)
    for (let k = 0; k < 3; k++) data[i + k] /= data[i + 3];
  return prepareEnvironment(width, height, data);
}
