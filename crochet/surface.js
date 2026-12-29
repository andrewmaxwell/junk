// The scarf's surface as a grid of points: flat on a table, or hung around a
// dress form. (u, v) is inches across and along the scarf, from its center.
import * as THREE from 'three';

export const STEP = 0.5; // inches between grid points

export const makeGrid = (width, length, place) => {
  const nu = Math.ceil(width / STEP) + 5;
  const nv = Math.ceil(length / STEP) + 5;
  const points = new Float32Array(nu * nv * 4);
  const grid = {nu, nv, points};
  grid.u = (i) => (i - (nu - 1) / 2) * STEP;
  grid.v = (j) => (j - (nv - 1) / 2) * STEP;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++)
      points.set(place(grid.u(i), grid.v(j)), (j * nu + i) * 4);
  }
  return grid;
};

const spline = (f) => [
  (1 - f) ** 3 / 6,
  (3 * f ** 3 - 6 * f ** 2 + 4) / 6,
  (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) / 6,
  f ** 3 / 6,
];

// The same smoothing the shader does, for things built on the CPU.
export const pointAt = ({nu, nv, points}, u, v, out = new THREE.Vector3()) => {
  const x = u / STEP + (nu - 1) / 2;
  const y = v / STEP + (nv - 1) / 2;
  const i = Math.min(Math.max(Math.floor(x), 1), nu - 3);
  const j = Math.min(Math.max(Math.floor(y), 1), nv - 3);
  const wu = spline(x - i);
  const wv = spline(y - j);
  out.set(0, 0, 0);
  for (let b = 0; b < 4; b++) {
    for (let a = 0; a < 4; a++) {
      const k = ((j + b - 1) * nu + i + a - 1) * 4;
      const w = wu[a] * wv[b];
      out.x += points[k] * w;
      out.y += points[k + 1] * w;
      out.z += points[k + 2] * w;
    }
  }
  return out;
};

export const frameAt = (grid, u, v) => {
  const e = 0.05;
  const p = pointAt(grid, u, v);
  const across = pointAt(grid, u + e, v).sub(pointAt(grid, u - e, v));
  const along = pointAt(grid, u, v + e).sub(pointAt(grid, u, v - e));
  across.normalize();
  along.normalize();
  return {p, across, along, out: across.clone().cross(along).normalize()};
};

// The dress form: an ellipse at each height [height, half width, half depth,
// how far forward its center is].
const profile = [
  [-34, 7.4, 4.9, 0.0],
  [-24, 7.0, 4.6, 0.0],
  [-19, 5.9, 4.1, 0.1],
  [-15, 5.1, 3.6, 0.2],
  [-10.5, 5.8, 4.1, 0.4],
  [-6.5, 6.7, 4.7, 0.6],
  [-3, 7.1, 4.1, 0.2],
  [-1, 7.0, 3.6, -0.1],
  [0.2, 6.0, 3.2, -0.2],
  [1.2, 4.2, 2.8, -0.2],
  [2.1, 2.8, 2.5, -0.1],
  [3.2, 2.3, 2.3, 0.1],
  [5, 2.2, 2.2, 0.3],
  [6.6, 2.2, 2.2, 0.4],
];
const profileCurves = [1, 2, 3].map(
  (k) =>
    new THREE.CubicInterpolant(
      profile.map((r) => r[0]),
      profile.map((r) => r[k]),
      1,
    ),
);
const TOP = profile[profile.length - 1][0];
const ellipseAt = (y) =>
  profileCurves.map((c) => c.evaluate(Math.min(y, TOP))[0]);

// The same ellipses looked up in a table, since the drape asks constantly.
const BOTTOM = profile[0][0];
const table = Array.from({length: (TOP - BOTTOM) * 20 + 2}, (_, i) =>
  ellipseAt(BOTTOM + i / 20),
);
const depthInForm = (x, y, z) => {
  const t = Math.min(
    Math.max((Math.min(y, TOP) - BOTTOM) * 20, 0),
    table.length - 2,
  );
  const i = Math.floor(t);
  const f = t - i;
  const [p, q] = [table[i], table[i + 1]];
  const a = p[0] + (q[0] - p[0]) * f;
  const b = p[1] + (q[1] - p[1]) * f;
  const c = p[2] + (q[2] - p[2]) * f;
  return (Math.hypot(x / a, (z - c) / b) - 1) * Math.min(a, b);
};

export const formGeometry = () => {
  const position = [];
  const index = [];
  const sides = 120;
  const heights = [];
  for (let y = -34; y < TOP; y += 0.15) heights.push(y);
  const ring = (y, scale) => {
    const [a, b, c] = ellipseAt(y);
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * 2 * Math.PI;
      position.push(Math.cos(t) * a * scale, y, Math.sin(t) * b * scale + c);
    }
  };
  heights.forEach((y) => ring(y, 1));
  // a rounded cap on the neck
  for (let i = 0; i <= 10; i++) {
    const t = (i / 10) * (Math.PI / 2);
    ring(TOP + 0.5 * Math.sin(t), 0.78 + 0.22 * Math.cos(t));
  }
  ring(TOP + 0.5, 0.001);
  const rings = position.length / 3 / (sides + 1);
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < sides; i++) {
      const a = j * (sides + 1) + i;
      const b = a + sides + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return {position, index};
};

// Pushes a point out of the form, dragging on it like wool on linen, and says
// whether it was touching. The neck goes on up forever here, standing in for a
// head, or the scarf slips off over the top.
const CLEARANCE = 0.22;
const FRICTION = 0.6;
const pushOut = (p, k, before) => {
  const y = p[k + 1];
  const d = depthInForm(p[k], y, p[k + 2]) - CLEARANCE;
  if (d >= 0) return false;
  const e = 0.05;
  const gx = depthInForm(p[k] + e, y, p[k + 2]) - CLEARANCE - d;
  const gy = depthInForm(p[k], y + e, p[k + 2]) - CLEARANCE - d;
  const gz = depthInForm(p[k], y, p[k + 2] + e) - CLEARANCE - d;
  const g2 = (gx * gx + gy * gy + gz * gz) / e;
  p[k] -= (d * gx) / g2;
  p[k + 1] -= (d * gy) / g2;
  p[k + 2] -= (d * gz) / g2;
  const g = Math.hypot(gx, gy, gz);
  const n = [gx / g, gy / g, gz / g];
  const slide = [0, 1, 2].map((a) => p[k + a] - before[k + a]);
  const into = slide[0] * n[0] + slide[1] * n[1] + slide[2] * n[2];
  for (let a = 0; a < 3; a++) slide[a] -= into * n[a];
  const grip = Math.min(1, (FRICTION * -d) / (Math.hypot(...slide) || 1));
  for (let a = 0; a < 3; a++) p[k + a] -= slide[a] * grip;
  return true;
};

// Where the scarf starts: a tall collar around the back of the neck, right
// side out, whose ends run forward and then roll over to hang face front.
const startingPose = (grid) => {
  const R = 3.7;
  const HEIGHT = 5.4;
  const quarter = (R * Math.PI) / 2;
  const up = new THREE.Vector3(0, 1, 0);
  const basis = (across, away) =>
    new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(across, away, across.clone().cross(away)),
    );
  for (const side of [-1, 1]) {
    const start = basis(up, new THREE.Vector3(0, 0, 1));
    const end = basis(
      new THREE.Vector3(-side, 0, 0),
      new THREE.Vector3(side * 0.06, -1, 0).normalize(),
    );
    const center = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const ds = STEP / 20;
    for (let s = 0, n = 0; ; s += ds, n++) {
      const past = s - quarter - 1.5;
      if (past < -1.5) {
        center.set(side * R * Math.sin(s / R), HEIGHT, -R * Math.cos(s / R));
        q.copy(start);
      } else {
        const t = Math.min(Math.max(past / 8, 0), 1);
        q.slerpQuaternions(start, end, t * t * (3 - 2 * t));
        center.addScaledVector(
          new THREE.Vector3(0, 1, 0).applyQuaternion(q),
          ds,
        );
      }
      if (n % 20) continue;
      const j = (grid.nv - 1) / 2 + (side * n) / 20;
      if (j < 0 || j >= grid.nv) break;
      const across = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      for (let i = 0; i < grid.nu; i++) {
        const p = center.clone().addScaledVector(across, grid.u(i));
        grid.points.set([p.x, p.y, p.z], (j * grid.nu + i) * 4);
      }
    }
  }
};

// Hangs the scarf around the form's neck by letting it fall there: points held
// a fixed distance apart, pulled down by gravity, kept out of the form and out
// of each other.
export const drape = (width, length, steps = 900) => {
  const grid = makeGrid(width, length, () => [0, 0, 0]);
  if (grid.nv % 2 === 0) throw new Error('needs a middle row');
  startingPose(grid);
  const {nu, nv, points: p} = grid;
  const before = p.slice();
  const links = [];
  const link = (di, dj, stiffness) => {
    for (let j = 0; j + dj < nv; j++) {
      for (let i = Math.max(0, -di); i + Math.max(di, 0) < nu; i++) {
        links.push([
          (j * nu + i) * 4,
          ((j + dj) * nu + i + di) * 4,
          Math.hypot(di, dj) * STEP,
          stiffness,
        ]);
      }
    }
  };
  link(1, 0, 1);
  link(0, 1, 1);
  link(1, 1, 0.3);
  link(-1, 1, 0.3);
  // crochet this thick doesn't like to fold sharply
  link(2, 0, 0.12);
  link(0, 2, 0.12);
  link(4, 0, 0.03);
  link(0, 4, 0.03);

  const THICK = 0.42;
  const keepApart = () => {
    const cells = new Map();
    const key = (x, y, z) => (x + 200) * 1e6 + (y + 200) * 1e3 + z + 200;
    const at = (k) => [0, 1, 2].map((a) => Math.floor(p[k + a] / THICK));
    for (let k = 0; k < p.length; k += 4) {
      const [cx, cy, cz] = at(k);
      for (let x = cx - 1; x <= cx + 1; x++) {
        for (let y = cy - 1; y <= cy + 1; y++) {
          for (let z = cz - 1; z <= cz + 1; z++) {
            for (const m of cells.get(key(x, y, z)) ?? []) {
              const dx = p[k] - p[m];
              const dy = p[k + 1] - p[m + 1];
              const dz = p[k + 2] - p[m + 2];
              const d = Math.hypot(dx, dy, dz);
              if (d >= THICK || d === 0) continue;
              const f = (0.5 * (THICK - d)) / d;
              p[k] += dx * f;
              p[k + 1] += dy * f;
              p[k + 2] += dz * f;
              p[m] -= dx * f;
              p[m + 1] -= dy * f;
              p[m + 2] -= dz * f;
            }
          }
        }
      }
      const own = key(cx, cy, cz);
      if (!cells.has(own)) cells.set(own, []);
      cells.get(own).push(k);
    }
  };

  const GRAVITY = 386 / 120 ** 2;
  for (let step = 0; step < steps; step++) {
    for (let k = 0; k < p.length; k += 4) {
      const touching = p[k + 3];
      const keep = touching ? 0.6 : 0.985;
      for (let a = 0; a < 3; a++) {
        const v = (p[k + a] - before[k + a]) * keep;
        before[k + a] = p[k + a];
        p[k + a] += v - (a === 1 ? GRAVITY : 0);
      }
      p[k + 3] = 0;
    }
    for (let round = 0; round < 8; round++) {
      for (const [a, b, rest, stiffness] of links) {
        const dx = p[b] - p[a];
        const dy = p[b + 1] - p[a + 1];
        const dz = p[b + 2] - p[a + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const f = (0.5 * stiffness * (d - rest)) / d;
        p[a] += dx * f;
        p[a + 1] += dy * f;
        p[a + 2] += dz * f;
        p[b] -= dx * f;
        p[b + 1] -= dy * f;
        p[b + 2] -= dz * f;
      }
      if (round % 4 === 3)
        for (let k = 0; k < p.length; k += 4)
          if (pushOut(p, k, before)) p[k + 3] = 1;
    }
    if (step % 2) keepApart();
  }
  return grid;
};
