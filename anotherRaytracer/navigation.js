// Screen-space rotations. A rotation acts on the entire camera tripod,
// so neither the world poles nor a manually rolled shot change drag axes.
import {cross, dot, normalize, sub} from './vec.js';

/** @typedef {number[]} V */
/** @param {V} p @param {V} d @param {number} t */
export const offset = (p, d, t) => p.map((v, i) => v + d[i] * t);

/** @param {V} axis @param {number} angle */
export function rotation(axis, angle) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return (/** @type {V} */ v) => {
    const perpendicular = cross(axis, v);
    const along = dot(axis, v) * (1 - c);
    return v.map((x, i) => x * c + perpendicular[i] * s + axis[i] * along);
  };
}

/** Shortest rotation taking unit ray a onto b. @param {V} a @param {V} b */
export function align(a, b) {
  const axis = cross(a, b);
  const size = Math.hypot(...axis);
  const cosine = dot(a, b);
  if (size < 1e-12) {
    if (cosine >= 0) return (/** @type {V} */ v) => v;
    return rotation(
      normalize(cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
      Math.PI,
    );
  }
  return rotation(normalize(axis), Math.atan2(size, cosine));
}

/**
 * Match the two rays without spinning the image around the optical axis.
 * The axis must be perpendicular to the ray difference (equal projections)
 * and to forward (no roll). Measure the angle in its perpendicular plane.
 * @param {V} a @param {V} b @param {V} forward
 */
export function grabRotation(a, b, forward) {
  const axis = cross(sub(a, b), forward);
  if (Math.hypot(...axis) < 1e-12) return align(a, b);
  const unit = normalize(axis);
  const angle = Math.atan2(
    dot(unit, cross(a, b)),
    dot(a, b) - dot(a, unit) * dot(b, unit),
  );
  return rotation(unit, angle);
}

/** Orbit the eye and screen together about an arbitrary world-space point.
 * @param {{position:V,forward:V,right:V,up:V}} basis
 * @param {V} pivot @param {number} x @param {number} y */
export function around(basis, pivot, x, y) {
  if (!x && !y) return basis;
  const axis = offset(
    basis.up.map((v) => -x * v),
    basis.right,
    -y,
  );
  const rotate = rotation(normalize(axis), Math.hypot(x, y));
  const position = offset(pivot, rotate(sub(basis.position, pivot)), 1);
  return {position, forward: rotate(basis.forward), right: rotate(basis.right)};
}
