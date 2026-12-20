// Fractals. They have no surface to solve
// for, only a distance estimate: how far a point is from the fractal, at
// most. A ray steps forward by that much until it's nearly touching
// (sphere tracing). The shader traces them as `intersectDistance` in
// shaders/fractals.js; this is the same, for picking.

import {dot} from './vec.js';

/** Half a sponge's side, in its unit ball: its corners just inside */
export const SPONGE_HALF = 0.57;
/** How far the Mandelbulb's own space reaches across its unit ball */
export const BULB_REACH = 1.3;
/** Its lowest point, below its center, at power 8, of its ball's radius */
export const BULB_BOTTOM = 1.02 / BULB_REACH;
/** Iterations of z -> z^power + c */
export const BULB_ITERATIONS = 8;
/**
 * The share of its distance each step along a Mandelbulb takes. Close up,
 * its distance overstates by up to about half, so full steps jump through
 * thin walls into the bulb's inside, which shows as smooth, shifting blobs.
 */
export const BULB_STRIDE = 0.6;

const mod = (/** @type {number} */ a, /** @type {number} */ m) =>
  a - m * Math.floor(a / m);

/**
 * Signed distance from p to a Menger sponge filling the cube from -1 to 1,
 * with this many levels of holes: negative inside. As spongeDistance in
 * shaders/fractals.js, which explains it.
 * @type {(p: number[], levels: number) => number}
 */
export const spongeDistance = (p, levels) => {
  const q = p.map((x) => Math.abs(x) - 1);
  let d =
    Math.min(Math.max(...q), 0) + Math.hypot(...q.map((x) => Math.max(x, 0)));
  let scale = 1;
  for (let i = 0; i < levels; i++) {
    const a = p.map((x) => mod(x * scale, 2) - 1);
    scale *= 3;
    const r = a.map((x) => 3 * Math.abs(x) - 1);
    const tunnels = Math.min(
      Math.max(r[0], r[1]),
      Math.max(r[1], r[2]),
      Math.max(r[2], r[0]),
    );
    d = Math.max(d, (tunnels - 1) / scale);
  }
  return d;
};

/**
 * Distance from p to the Mandelbulb of this power, at most: the
 * Mandelbrot set's z -> z^2 + c in 3D, raising a point to a power by
 * multiplying its angles from the vertical and around it. Negative inside,
 * though only roughly. y is up, its axis of symmetry.
 * @type {(p: number[], power: number) => number}
 */
export const bulbDistance = (p, power) => {
  let z = [...p];
  let dr = 1;
  let r = Math.hypot(...z);
  for (let i = 0; i < BULB_ITERATIONS && r <= 2; i++) {
    const theta = Math.atan2(Math.hypot(z[0], z[2]), z[1]) * power;
    const phi = Math.atan2(z[2], z[0]) * power;
    dr = r ** (power - 1) * power * dr + 1;
    const zr = r ** power;
    z = [
      zr * Math.sin(theta) * Math.cos(phi) + p[0],
      zr * Math.cos(theta) + p[1],
      zr * Math.sin(theta) * Math.sin(phi) + p[2],
    ];
    r = Math.hypot(...z);
  }
  return (0.5 * Math.log(Math.max(r, 1e-12)) * r) / dr;
};

/**
 * Where a ray first hits a fractal, or Infinity: from o in direction d in
 * its own space, where it fits in a unit ball, and d is 1 / its radius
 * long, so distances along the ray are the world's. Each step takes `stride`
 * of the distance; see BULB_STRIDE.
 * @type {(o: number[], d: number[], distance: (p:number[])=>number, tolerance:number, stride?: number) => number}
 */
export const hitFractal = (o, d, distance, tolerance, stride = 1) => {
  const a = dot(d, d);
  const b = dot(o, d);
  const det = b * b - a * (dot(o, o) - 1);
  if (det < 0) return Infinity;
  const leave = (-b + Math.sqrt(det)) / a;
  const scale = 1 / Math.sqrt(a);
  let t = Math.max(0, (-b - Math.sqrt(det)) / a);
  // Mandelbulbs, picked within 0.4 millionths of their radius, so clicks find
  // the detail of close-ups, creep up on it
  for (let i = 0; i < 3000 && t < leave; i++) {
    const p = o.map((x, k) => x + d[k] * t);
    const dist = distance(p) * scale;
    if (dist < tolerance) return t;
    t += dist * stride;
  }
  return Infinity;
};

// Stable shape IDs are part of shared URLs and GPU records.
export const TETRA = 10,
  OCTA = 11,
  FLAKE = 12,
  JULIA = 13;

/** Fold into the nearest child, then measure the final solid in its own units.
 * @type {(kind:number, p:number[], levels:number)=>number} */
export function foldedDistance(kind, p, levels) {
  let [x, y, z] = p;
  if (kind === JULIA) {
    // Real component x, imaginary components y,z,w. Slice at w=0.
    let w = 0,
      derivative = 1;
    x *= 1.65;
    y *= 1.65;
    z *= 1.65;
    for (let i = 0; i <= levels; i++) {
      const r = Math.hypot(x, y, z, w);
      if (r > 4 || i === levels)
        return (
          (0.5 * r * Math.log(Math.max(r, 1e-8))) /
          (1.65 * Math.max(derivative, 1e-8))
        );
      derivative *= 2 * r;
      [x, y, z, w] = [
        x * x - y * y - z * z - w * w - 0.2,
        2 * x * y + 0.7,
        2 * x * z,
        2 * x * w + 0.1,
      ];
    }
    return 0;
  }
  let scale = 1,
    nearest = Infinity;
  for (let i = 0; i <= levels; i++) {
    if (kind === TETRA) {
      if (x + y < 0) [x, y] = [-y, -x];
      if (x + z < 0) [x, z] = [-z, -x];
      if (y + z < 0) [y, z] = [-z, -y];
      if (i === levels)
        return (
          ((-Math.min(x + y + z, x - y - z, y - x - z, z - x - y) - 0.57) *
            scale) /
          Math.sqrt(3)
        );
      x = 2 * x - 0.57;
      y = 2 * y - 0.57;
      z = 2 * z - 0.57;
      scale *= 0.5;
    } else {
      x = Math.abs(x);
      y = Math.abs(y);
      z = Math.abs(z);
      if (x < y) [x, y] = [y, x];
      if (x < z) [x, z] = [z, x];
      if (kind === OCTA) {
        if (i === levels) return ((x + y + z - 0.99) * scale) / Math.sqrt(3);
        x = 2 * x - 0.99;
        y *= 2;
        z *= 2;
        scale *= 0.5;
      } else {
        nearest = Math.min(nearest, (Math.hypot(x, y, z) - 0.33) * scale);
        x = 3 * x - 1.32;
        y *= 3;
        z *= 3;
        scale /= 3;
      }
    }
  }
  return nearest;
}
