// The shape of the yarn in each stitch, as tubes swept along curves.
// Curves are in stitch space: x across the stitch (0 to 1), y up the row
// (0 to 1), z toward the right side in inches.
import * as THREE from 'three';

const flipX = (points) => points.map(([x, y, z]) => [1 - x, y, z]);
const both = (points) => [points, flipX(points)];

// Each curve is the path of one visible strand. Where a strand dives under
// another it just ends, since nobody can see it there.
const curves = {
  // front: the two legs of the V, then the loops along the top.
  // back: two short legs with a bar across them.
  sc: [
    ...both([
      [0.56, -0.3, -0.01],
      [0.41, 0.02, 0.05],
      [0.24, 0.42, 0.085],
      [0.1, 0.8, 0.075],
      [0.02, 1.08, 0.01],
    ]),
    [
      [-0.25, 1.08, 0.0],
      [0.1, 0.98, 0.045],
      [0.55, 0.94, 0.06],
      [0.95, 1.02, 0.04],
      [1.2, 1.08, -0.01],
    ],
    [
      [-0.2, 1.08, 0.0],
      [0.15, 1.02, -0.04],
      [0.6, 1.0, -0.055],
      [1.0, 1.05, -0.02],
      [1.2, 1.08, 0.0],
    ],
    ...both([
      [0.5, -0.2, 0.0],
      [0.36, 0.05, -0.055],
      [0.27, 0.4, -0.075],
      [0.36, 0.75, -0.04],
    ]),
    [
      [-0.1, 0.8, -0.02],
      [0.18, 0.62, -0.085],
      [0.5, 0.56, -0.1],
      [0.82, 0.62, -0.085],
      [1.1, 0.8, -0.02],
    ],
  ],
  // a double crochet reaching down two extra rows, in front of everything
  mdc: [
    ...both([
      [0.52, -2.2, 0.0],
      [0.38, -1.9, 0.09],
      [0.31, -1.4, 0.125],
      [0.33, -0.85, 0.13],
      [0.42, -0.5, 0.11],
    ]),
    [
      [0.02, -0.75, 0.06],
      [0.25, -0.62, 0.135],
      [0.6, -0.38, 0.155],
      [0.98, -0.2, 0.07],
    ],
    ...both([
      [0.52, -0.55, 0.08],
      [0.4, -0.15, 0.125],
      [0.24, 0.35, 0.12],
      [0.1, 0.78, 0.09],
      [0.02, 1.08, 0.01],
    ]),
    [
      [-0.25, 1.08, 0.0],
      [0.1, 0.98, 0.045],
      [0.55, 0.94, 0.06],
      [0.95, 1.02, 0.04],
      [1.2, 1.08, -0.01],
    ],
    [
      [-0.1, 0.8, -0.0],
      [0.18, 0.62, -0.05],
      [0.5, 0.56, -0.06],
      [0.82, 0.62, -0.05],
      [1.1, 0.8, -0.0],
    ],
  ],
  // one link of a chain
  ch: [
    [
      [-0.35, 0.62, -0.05],
      [0.0, 0.42, -0.03],
      [0.45, 0.36, -0.03],
      [0.85, 0.5, -0.04],
      [1.1, 0.62, -0.06],
    ],
    [
      [-0.35, 0.6, -0.05],
      [0.0, 0.8, -0.03],
      [0.45, 0.86, -0.03],
      [0.85, 0.72, -0.04],
      [1.1, 0.6, -0.06],
    ],
    [
      [-0.3, 0.62, -0.07],
      [0.2, 0.6, -0.12],
      [0.7, 0.6, -0.12],
      [1.2, 0.62, -0.07],
    ],
  ],
};

export const stitchTypes = Object.keys(curves);

// Sweeps a tube along each curve. Vertices keep the point on the curve and the
// direction out from it separately, so the shader can bend the curve along with
// the fabric and still make the yarn round. aCoord is (inches along the
// strand, angle around it, strand number, 0 at the ends).
export const tubes = (paths, {segments, sides}) => {
  const center = [];
  const dir = [];
  const coord = [];
  const index = [];
  paths.forEach((path, strand) => {
    const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
    const length = curve.getLength();
    const frames = curve.computeFrenetFrames(segments, false);
    const first = center.length / 3;
    for (let i = 0; i <= segments; i++) {
      const p = curve.getPointAt(i / segments);
      const end = Math.min(i, segments - i) / segments;
      for (let j = 0; j <= sides; j++) {
        const angle = (j / sides) * 2 * Math.PI;
        const d = frames.normals[i]
          .clone()
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(frames.binormals[i], Math.sin(angle));
        center.push(p.x, p.y, p.z);
        dir.push(d.x, d.y, d.z);
        coord.push((i / segments) * length, angle, strand, end);
        if (i < segments && j < sides) {
          const a = first + i * (sides + 1) + j;
          const b = a + sides + 1;
          index.push(a, a + 1, b, b, a + 1, b + 1);
        }
      }
    }
  });
  return {center, dir, coord, index};
};

// Short loose fibers standing off the same curves, drawn as lines.
export const fibers = (paths, perInch, random) => {
  const center = [];
  const dir = [];
  const coord = [];
  const index = [];
  paths.forEach((path, strand) => {
    const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
    const length = curve.getLength();
    const count = Math.round(length * perInch);
    const steps = 4;
    for (let i = 0; i < count; i++) {
      let t = 0.05 + 0.9 * random();
      let angle = random() * 2 * Math.PI;
      const dt = ((random() - 0.5) * 0.16) / length;
      const turn = (random() - 0.5) * 2.5;
      const height = 0.25 + random() ** 2 * 0.9;
      const first = center.length / 3;
      for (let s = 0; s <= steps; s++) {
        const p = curve.getPointAt(Math.min(Math.max(t, 0), 1));
        const tangent = curve.getTangentAt(Math.min(Math.max(t, 0), 1));
        const n = new THREE.Vector3(0, 0, 1).cross(tangent).normalize();
        const b = tangent.clone().cross(n);
        const reach = 0.95 + height * Math.sin((s / steps) * 2.2);
        const d = n
          .multiplyScalar(Math.cos(angle) * reach)
          .addScaledVector(b, Math.sin(angle) * reach);
        center.push(p.x, p.y, p.z);
        dir.push(d.x, d.y, d.z);
        coord.push(t * length, angle, strand, random());
        if (s) index.push(first + s - 1, first + s);
        t += dt;
        angle += turn / steps;
      }
    }
  });
  return {center, dir, coord, index};
};

// Curves for a stitch in inches, given the size of one stitch.
export const stitchCurves = (type, width, height) =>
  curves[type].map((path) =>
    path.map(([x, y, z]) => new THREE.Vector3(x * width, y * height, z)),
  );
