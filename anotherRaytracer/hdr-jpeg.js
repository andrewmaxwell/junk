import {linear} from './half-srgb.js';

const text = new TextEncoder();
const iso = text.encode('urn:iso:std:iso:ts:21496:-1\0');

/** @param {number} marker @param {Uint8Array[]} parts */
function segment(marker, ...parts) {
  const length = 2 + parts.reduce((n, p) => n + p.length, 0);
  const bytes = new Uint8Array(length + 2);
  bytes.set([255, marker, length >> 8, length & 255]);
  let offset = 4;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** Adobe gain map XMP for readers predating ISO 21496-1.
 * @param {string} attrs @param {string} [items] */
function xmp(attrs, items = '') {
  return segment(
    0xe1,
    text.encode(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" ${attrs}>${items}</rdf:Description>
</rdf:RDF></x:xmpmeta>`),
  );
}

/** @param {number} stops */
function gainMetadata(stops) {
  // Version 0, one gain channel, base color space, individual fractions.
  const data = new Uint8Array(5 + 7 * 8);
  data[4] = 0x40;
  const fields = new DataView(data.buffer);
  // Base and alternate headroom, min and max log gain, gamma, both offsets.
  for (const [i, n] of [0, stops, 0, stops, 1, 0, 0].entries()) {
    fields.setUint32(5 + 8 * i, Math.round(n * 65536));
    fields.setUint32(9 + 8 * i, 65536);
  }
  return segment(0xe2, iso, data);
}

/** CIPA MP index. The second offset is relative to the TIFF byte-order mark.
 * @param {number} originalLength @param {number} extraLength @param {number} gainLength */
function mpIndex(originalLength, extraLength, gainLength) {
  const tiff = new Uint8Array(82);
  const v = new DataView(tiff.buffer);
  tiff.set([77, 77, 0, 42, 0, 0, 0, 8, 0, 3]);
  const entries = [
    [0xb000, 7, 4, 0x30313030],
    [0xb001, 4, 1, 2],
    [0xb002, 7, 32, 50],
  ];
  for (const [i, [tag, type, count, value]] of entries.entries()) {
    const pos = 10 + 12 * i;
    v.setUint16(pos, tag);
    v.setUint16(pos + 2, type);
    v.setUint32(pos + 4, count);
    v.setUint32(pos + 8, value);
  }
  // This segment immediately precedes the original base JPEG after its SOI.
  v.setUint32(50, 0x030000);
  v.setUint32(54, originalLength + extraLength + tiff.length + 8);
  v.setUint32(70, gainLength);
  v.setUint32(74, tiff.length + originalLength - 2);
  return segment(0xe2, text.encode('MPF\0'), tiff);
}

/** @param {Uint8Array<ArrayBuffer>} base @param {Uint8Array<ArrayBuffer>} gain @param {number} stops */
export function packageJpeg(base, gain, stops) {
  const gainXmp = xmp(
    `hdrgm:GainMapMin="0" hdrgm:GainMapMax="${stops}" hdrgm:Gamma="1" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0" hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="${stops}" hdrgm:BaseRenditionIsHDR="False"`,
  );
  const secondary = gainMetadata(stops);
  const gainLength = gain.length + gainXmp.length + secondary.length;
  const primary = xmp(
    'xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/"',
    `
<Container:Directory><rdf:Seq>
<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li>
<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gainLength}"/></rdf:li>
</rdf:Seq></Container:Directory>`,
  );
  const version = segment(0xe2, iso, new Uint8Array(4));
  const mp = mpIndex(base.length, primary.length + version.length, gainLength);
  return new Blob(
    [
      base.subarray(0, 2),
      primary,
      version,
      mp,
      base.subarray(2),
      gain.subarray(0, 2),
      gainXmp,
      secondary,
      gain.subarray(2),
    ],
    {type: 'image/jpeg'},
  );
}

/** @param {number} x */
function srgb(x) {
  return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
}

/** Preserve hue with a shared shoulder. Its inverse is a scalar gain,
 * so JPEG chroma subsampling cannot tint the recovered highlights.
 * @param {Uint16Array} pixels @param {number} width @param {number} height @param {number} bytesPerRow */
export async function hdrJpeg(pixels, width, height, bytesPerRow) {
  const base = new ImageData(width, height),
    gain = new ImageData(width, height);
  let max = 1;
  for (let y = 0; y < height; y++) {
    let i = (y * bytesPerRow) / 2;
    for (let x = 0; x < width; x++, i += 4)
      max = Math.max(
        max,
        linear[pixels[i]],
        linear[pixels[i + 1]],
        linear[pixels[i + 2]],
      );
  }
  const stops = Math.max(1, Math.ceil(Math.log2(max) * 4) / 4);
  let j = 0;
  for (let y = 0; y < height; y++) {
    let i = (y * bytesPerRow) / 2;
    for (let x = 0; x < width; x++, i += 4, j += 4) {
      const r = linear[pixels[i]],
        g = linear[pixels[i + 1]],
        b = linear[pixels[i + 2]];
      const peak = Math.max(r, g, b);
      const scale =
        peak <= 0.65 ? 1 : (1 - 0.35 * Math.exp((0.65 - peak) / 0.35)) / peak;
      base.data[j] = srgb(r * scale);
      base.data[j + 1] = srgb(g * scale);
      base.data[j + 2] = srgb(b * scale);
      const code = (-255 * Math.log2(scale)) / stops;
      gain.data[j] = gain.data[j + 1] = gain.data[j + 2] = code;
      gain.data[j + 3] = base.data[j + 3] = 255;
    }
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', {alpha: false});
  if (!ctx) throw Error('Offscreen canvas unavailable');
  const encode = async (/** @type {ImageData} */ image) => {
    ctx.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: 0.97,
    });
    if (blob.type !== 'image/jpeg') throw Error('JPEG encoder unavailable');
    return new Uint8Array(await blob.arrayBuffer());
  };
  return packageJpeg(await encode(base), await encode(gain), stops);
}
