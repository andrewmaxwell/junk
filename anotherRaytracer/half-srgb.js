// Look up linear light from nonnegative extended sRGB half floats.
export const linear = new Float32Array(65536);
for (let bits = 0; bits < 0x7c00; bits++) {
  const exponent = bits >> 10;
  const x = exponent
    ? (1 + (bits & 1023) / 1024) * 2 ** (exponent - 15)
    : bits * 2 ** -24;
  linear[bits] = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}
