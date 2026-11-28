// Turns genes into a body: every part's shape, size and pose as built, the
// rigid body it belongs to, and the hinge it swings on. Pure geometry, no
// physics engine.
//
// Each part's own frame has its length along y, and it hangs from its top:
// its pivot is at the top of the part, and it grows away from its parent
// along its own -y.

import {MAX_PARTS, copies, partCount} from './genome.js';

export const DENSITY = 1000; // kg/m³, about what animals weigh
// Peak force per square meter of muscle, about what vertebrate muscle manages.
// A joint's strongest torque comes from a muscle as thick as the joint.
const MUSCLE_STRESS = 3e5; // N/m²
const MAX_SIZE = 2; // m, the most any creature can measure in any direction
// Rapier's joints go unstable when one side far outweighs the other.
const MAX_MASS_RATIO = 10;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// A gene of about -1..1 mapped onto lo..hi.
const span = (lo, hi, gene) => lo + ((hi - lo) * (clamp(gene, -1, 1) + 1)) / 2;
// The same, but evenly on a log scale, as sizes vary in nature: as many
// parts between 2 and 4cm as between 16 and 32cm.
const logSpan = (lo, hi, gene) =>
  lo * (hi / lo) ** ((clamp(gene, -1, 1) + 1) / 2);

// ---------- Vectors and quaternions ----------

export const add = (a, b) => ({x: a.x + b.x, y: a.y + b.y, z: a.z + b.z});
export const sub = (a, b) => ({x: a.x - b.x, y: a.y - b.y, z: a.z - b.z});
export const scale = (a, s) => ({x: a.x * s, y: a.y * s, z: a.z * s});
const length = (a) => Math.hypot(a.x, a.y, a.z);
const normalize = (a, fallback) => {
  const l = length(a);
  return l > 1e-6 ? scale(a, 1 / l) : fallback;
};
const vector = ([x, y, z]) => ({x, y, z});
export const IDENTITY = {w: 1, x: 0, y: 0, z: 0};

export const qMul = (a, b) => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
export const qConj = (q) => ({w: q.w, x: -q.x, y: -q.y, z: -q.z});
// rotate v by q, or by q's inverse
export const rotate = (q, v) => {
  const {x, y, z} = qMul(qMul(q, {w: 0, ...v}), qConj(q));
  return {x, y, z};
};
export const unrotate = (q, v) => rotate(qConj(q), v);
// A rotation by |v| radians about v.
const fromRotationVector = (v) => {
  const angle = length(v);
  if (angle < 1e-9) return IDENTITY;
  const s = Math.sin(angle / 2) / angle;
  return {w: Math.cos(angle / 2), x: v.x * s, y: v.y * s, z: v.z * s};
};
// The shortest rotation taking unit vector a to unit vector b.
const between = (a, b) => {
  const d = a.x * b.x + a.y * b.y + a.z * b.z;
  if (d < -0.999999) {
    // Opposite: turn half way round any axis square to a.
    const axis = normalize({x: 0, y: -a.z, z: a.y}, {x: 0, y: 0, z: 1});
    return {w: 0, ...axis};
  }
  const c = {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
  const q = {w: 1 + d, ...c};
  const l = Math.hypot(q.w, q.x, q.y, q.z);
  return {w: q.w / l, x: q.x / l, y: q.y / l, z: q.z / l};
};

// Mirroring reflects a part's place across its parent's xy plane. Positions
// flip z; a rotation R becomes MRM, which is (w, -x, -y, z); a hinge axis is
// an axial vector, so it becomes -(Ma), which keeps mirrored joints moving
// as mirror images when they get the same command.
const mirrorPoint = (p) => ({x: p.x, y: p.y, z: -p.z});
const mirrorRotation = (q) => ({w: q.w, x: -q.x, y: -q.y, z: q.z});
const mirrorAxis = (a) => ({x: -a.x, y: -a.y, z: a.z});

// ---------- Shapes ----------

// A part's shape and size from its genes, shrunk or grown by `grow`.
const makeShape = (part, grow) => {
  const [len, width, depth] = part.size;
  const s = (lo, hi, g) => logSpan(lo, hi, g) * grow;
  switch (part.shape) {
    case 'box':
      return {
        kind: 'box',
        hx: s(0.02, 0.35, width),
        hy: s(0.02, 0.35, len),
        hz: s(0.02, 0.35, depth),
      };
    case 'capsule':
      return {
        kind: 'capsule',
        half: s(0.02, 0.35, len),
        radius: s(0.02, 0.15, width),
      };
    case 'cylinder':
      return {
        kind: 'cylinder',
        half: s(0.02, 0.35, len),
        radius: s(0.02, 0.2, width),
      };
    default:
      return {kind: 'ball', radius: s(0.03, 0.22, len)};
  }
};

// From a shape's center to its top, along its own y.
const top = (shape) =>
  ({box: shape.hy, capsule: shape.half + shape.radius, cylinder: shape.half})[
    shape.kind
  ] ?? shape.radius;

const volume = (shape) => {
  const {kind, radius: r} = shape;
  if (kind === 'box') return 8 * shape.hx * shape.hy * shape.hz;
  if (kind === 'ball') return (4 / 3) * Math.PI * r ** 3;
  const tube = Math.PI * r * r * 2 * shape.half;
  return kind === 'capsule' ? tube + (4 / 3) * Math.PI * r ** 3 : tube;
};

// How thick the shape is across its length, as a radius.
const thickness = (shape) =>
  shape.kind === 'box' ? Math.sqrt(shape.hx * shape.hz) : shape.radius;

// How far a ray from the shape's center, along unit vector d in its own
// frame, goes before it leaves the shape.
const surfaceDistance = (shape, d) => {
  const across = Math.hypot(d.x, d.z);
  switch (shape.kind) {
    case 'box':
      return Math.min(
        shape.hx / Math.abs(d.x),
        shape.hy / Math.abs(d.y),
        shape.hz / Math.abs(d.z),
      );
    case 'cylinder':
      return Math.min(shape.half / Math.abs(d.y), shape.radius / across);
    case 'capsule': {
      const side = shape.radius / across;
      if (Math.abs(d.y) * side <= shape.half) return side;
      // Through an end cap, a sphere centered at (0, ±half, 0).
      const c = Math.sign(d.y) * shape.half;
      const dc = d.y * c;
      return dc + Math.sqrt(dc * dc - c * c + shape.radius ** 2);
    }
    default:
      return shape.radius;
  }
};

// How far the shape reaches from its center along unit vector u, given in
// its own frame.
export const reach = (shape, u) => {
  const {kind, radius: r} = shape;
  if (kind === 'box') {
    return (
      Math.abs(u.x) * shape.hx +
      Math.abs(u.y) * shape.hy +
      Math.abs(u.z) * shape.hz
    );
  }
  if (kind === 'ball') return r;
  if (kind === 'capsule') return Math.abs(u.y) * shape.half + r;
  return Math.abs(u.y) * shape.half + r * Math.sqrt(Math.max(0, 1 - u.y * u.y));
};

// ---------- The body ----------

const DOWN = {x: 0, y: -1, z: 0};

// Every copy of every part, root first, in the order their wiring is kept:
// {gene, wiring, shape, center, rotation, mass, body, parent, joint, name}.
// `body` groups parts fused into one rigid body; `parent` is the part it
// grows from. A jointed part's `joint` has its pivot, hinge axis (world),
// angle limits, resting angle and strongest torque. Returns the problem
// instead if the body can't be built.
export const buildPlan = (genome) => {
  if (partCount(genome) > MAX_PARTS)
    return {parts: [], problem: 'too many parts'};
  const parts = [];
  const copyIndex = new Map([...copies(genome).keys()].map((p) => [p, 0]));
  const place = (gene, shape, pivot, rotation, parent, mirrored, name) => {
    const center = sub(pivot, rotate(rotation, {x: 0, y: top(shape), z: 0}));
    const jointed = parent && !gene.rigid;
    const part = {
      gene,
      wiring: gene.wiring[copyIndex.get(gene)],
      shape,
      center,
      rotation,
      mass: DENSITY * volume(shape),
      body: jointed || !parent ? parts.length : parent.body,
      parent: parent ? parts.indexOf(parent) : -1,
      name,
    };
    copyIndex.set(gene, copyIndex.get(gene) + 1);
    if (jointed) {
      let axis = normalize(vector(gene.axis), {x: 0, y: 0, z: 1});
      if (mirrored) axis = mirrorAxis(axis);
      const rest = gene.rest * 0.8;
      const range = Math.max(span(0.2, 1.4, gene.range), Math.abs(rest) + 0.1);
      const radius = Math.min(thickness(shape), thickness(parent.shape));
      part.joint = {
        pivot,
        axis: rotate(rotation, axis),
        min: rest - range,
        max: rest + range,
        rest,
        range,
        torque: MUSCLE_STRESS * Math.PI * radius ** 3,
      };
    }
    parts.push(part);
    return part;
  };

  // Grow a part (all its repeats, and its mirror image if it has one) and
  // its children from a parent part. `mirrored` says whether this branch is
  // already a mirror image, which flips how mirror images within it turn.
  const grow = (gene, parent, mirrored, name) => {
    for (const side of gene.mirror ? [false, true] : [false]) {
      const flip = mirrored !== side;
      const sideName = gene.mirror ? `${name}${side ? 'R' : 'L'}` : name;
      let host = parent;
      let tip; // where the next copy grows, in the host's frame
      let turn; // the copy's rotation relative to its host
      for (let k = 0; k < gene.repeat; k++) {
        const shape = makeShape(gene, (1 + 0.2 * gene.taper) ** k);
        if (k === 0) {
          // Grow out of the parent's surface, pointing away from its center,
          // then turn.
          const d = normalize(vector(gene.at), DOWN);
          tip = scale(d, surfaceDistance(host.shape, d));
          turn = qMul(
            between(DOWN, d),
            fromRotationVector(scale(vector(gene.turn), 0.6)),
          );
        } else {
          // Grow out of the last copy's far end, turned the same way again,
          // so chains curl.
          tip = scale(DOWN, 2 * top(host.shape));
          turn = fromRotationVector(scale(vector(gene.turn), 0.6));
        }
        const pivot = add(
          host.center,
          rotate(host.rotation, flip ? mirrorPoint(tip) : tip),
        );
        const rotation = qMul(
          host.rotation,
          flip ? mirrorRotation(turn) : turn,
        );
        const copyName = gene.repeat > 1 ? `${sideName}.${k + 1}` : sideName;
        host = place(gene, shape, pivot, rotation, host, flip, copyName);
      }
      gene.children.forEach((child, c) =>
        grow(child, host, flip, `${sideName}${c + 1}`),
      );
    }
  };

  const root = place(
    genome.root,
    makeShape(genome.root, 1),
    {x: 0, y: 0, z: 0},
    IDENTITY,
    null,
    false,
    'body',
  );
  // The root's pivot is meaningless; center it on the origin.
  root.center = {x: 0, y: 0, z: 0};
  genome.root.children.forEach((child, c) =>
    grow(child, root, false, `${c + 1}`),
  );
  return {parts, problem: problems(parts)};
};

// Why a body can't be built, if it can't: too big, or a joint between
// parts of very different weight. Overlapping parts are found by sim.js,
// which has the physics engine's shapes.
const problems = (parts) => {
  const lo = {x: Infinity, y: Infinity, z: Infinity};
  const hi = {x: -Infinity, y: -Infinity, z: -Infinity};
  for (const part of parts) {
    for (const axis of ['x', 'y', 'z']) {
      const u = unrotate(part.rotation, {x: 0, y: 0, z: 0, [axis]: 1});
      const r = reach(part.shape, u);
      lo[axis] = Math.min(lo[axis], part.center[axis] - r);
      hi[axis] = Math.max(hi[axis], part.center[axis] + r);
    }
  }
  if (['x', 'y', 'z'].some((a) => hi[a] - lo[a] > MAX_SIZE)) return 'too big';
  const bodyMass = new Map();
  for (const p of parts)
    bodyMass.set(p.body, (bodyMass.get(p.body) ?? 0) + p.mass);
  for (const p of parts) {
    if (!p.joint) continue;
    const a = bodyMass.get(p.body);
    const b = bodyMass.get(parts[p.parent].body);
    if (Math.max(a, b) / Math.min(a, b) > MAX_MASS_RATIO)
      return 'lopsided joint';
  }
  return null;
};
