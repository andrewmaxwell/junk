// The shapes scenes are made of: balls, flat plates, teapots, diamonds and
// fractals. Packed into arrays for the shader, and hit by rays for picking.

import {DIAMOND_BOTTOM, hitDiamond} from './diamond.js';
import {
  BULB_BOTTOM,
  BULB_REACH,
  BULB_STRIDE,
  bulbDistance,
  spongeDistance,
  SPONGE_HALF,
  hitFractal,
  foldedDistance,
  TETRA,
  OCTA,
  FLAKE,
  JULIA,
} from './fractal.js';
import {buildHierarchy} from './hierarchy.js';
import {TEAPOT_BOTTOM, hitTeapot} from './teapot.js';
import {cross, dot} from './vec.js';

// Shapes
export const SPHERE = 0;
export const PLATE = 1;
export const TEAPOT = 2;
export const DIAMOND = 3;
export const SPONGE = 4;
export const MANDELBULB = 5;
export const BOX = 6,
  CYLINDER = 7,
  CAPSULE = 8,
  TORUS = 9;
export const solids = {
  box: BOX,
  cylinder: CYLINDER,
  capsule: CAPSULE,
  torus: TORUS,
};

// Materials
export const DIFFUSE = 0;
export const MIRROR = 1;
export const GLASS = 2;
export const LIGHT = 3;

/**
 * @typedef {{
 *   shape: number,
 *   center: number[],
 *   radius: number,
 *   normal: number[],
 *   u: number[], v: number[],
 *   halfWidth: number, halfHeight: number,
 *   turn: number, tilt: number, dimensions: number[],
 *   level: number,
 *   color: number[],
 *   material: number,
 *   id?: number,
 *   finish: number,
 *   textureScale: number,
 *   gloss: number,
 *   roughness: number,
 *   ior: number,
 *   haze: number,
 *   hole: number,
 *   oneSided: boolean,
 *   sky: boolean,
 * }} Shape
 * Spheres use `radius`. Plates are rectangles facing `normal`, spanning
 * halfWidth along u and halfHeight along v. Teapots (teapot.js) fit in a
 * ball of `radius` around `center`, turned `turn` degrees around the
 * vertical, with the spout toward +x at 0. Diamonds (diamond.js) are
 * round brilliant cuts, table up, fit and turned the same way. So do
 * fractals (fractal.js): Menger sponges with `level` levels of holes, and
 * Mandelbulbs of power `level`.
 *
 * `color` is the surface color, or for lights, the emitted light. Plate
 * lights shine from their front only.
 *
 * Diffuse surfaces are paint, which can have a glossy clear coat, like
 * varnish: `gloss` is how much of the surface it covers (0 to 1). Like real
 * varnish, it reflects a little head on and more toward grazing angles.
 * `roughness` is how blurry its reflections are: 0 is a perfect mirror,
 * around 0.03 polished, 0.1 glossy, 0.3 satin (GGX's alpha). Mirrors are
 * metal: they reflect their `color`, whiter toward grazing angles, and with
 * a `roughness`, blurrily, like brushed metal.
 *
 * Glass is colored by `color` as light goes through it: that's what's left
 * after going as far as its radius. Glass plates are thin panes, like a
 * window's: light goes straight through, tinted by `color`. `ior` is how much it bends light (its index of
 * refraction, for yellow): 1.33 for water, 1.5 for glass, 2.42 for diamond.
 * With a `roughness`, it's frosted, or a pane is wavy, like old glass, in
 * ripples that slope by about that much. `haze` is how cloudy it is inside: the
 * chance per unit of distance that light scatters off something in it, so
 * beams of light show through it. Teapots, diamonds and fractals can't be
 * lights, and Mandelbulbs can't be glass.
 *
 * A plate with a `hole` has a round hole of that radius in its middle, like
 * a wall with a round window. Lights can't have holes.
 *
 * One-sided plates are invisible from behind, so walls disappear when the
 * camera orbits outside them, like a dollhouse.
 *
 * A `sky` light is a dome whose color in each direction is the scene's sky
 * (see `sky` in Scene) times `color`.
 */

/** @type {(radius: number, center: number[], color: number[], material: number, gloss?: number, roughness?: number) => Shape} */
export const sphere = (
  radius,
  center,
  color,
  material,
  gloss = 0,
  roughness = 0,
) => ({
  shape: SPHERE,
  finish: 0,
  textureScale: 1,
  center,
  radius,
  normal: [0, 0, 0],
  u: [0, 0, 0],
  v: [0, 0, 0],
  halfWidth: 0,
  halfHeight: 0,
  turn: 0,
  level: 0,
  tilt: 0,
  dimensions: [0, 0, 0, 0],
  color,
  material,
  gloss,
  roughness,
  ior: 1.5,
  haze: 0,
  hole: 0,
  oneSided: false,
  sky: false,
});

/**
 * A teapot standing on the floor at height `floor`, in a ball of `radius`
 * around (x, z)
 * @type {(radius: number, [x, floor, z]: number[], turn: number, color: number[], material: number, gloss?: number, roughness?: number) => Shape}
 */
export const teapot = (
  radius,
  [x, floor, z],
  turn,
  color,
  material,
  gloss = 0,
  roughness = 0,
) => ({
  ...sphere(
    radius,
    [x, floor - TEAPOT_BOTTOM * radius, z],
    color,
    material,
    gloss,
    roughness,
  ),
  shape: TEAPOT,
  turn,
});

/**
 * A diamond with its culet on the floor at height `floor`, in a ball of
 * `radius` around (x, z): diamond glass, which bends light as much as real
 * diamond does
 * @type {(radius: number, [x, floor, z]: number[], turn: number, color?: number[]) => Shape}
 */
export const diamond = (radius, [x, floor, z], turn, color = [1, 1, 1]) => ({
  ...sphere(radius, [x, floor - DIAMOND_BOTTOM * radius, z], color, GLASS),
  shape: DIAMOND,
  turn,
  ior: 2.42,
});

/**
 * A Menger sponge with this many levels of holes, standing on the floor at
 * height `floor`, in a ball of `radius` around (x, z)
 * @type {(radius: number, [x, floor, z]: number[], turn: number, levels: number, color: number[], material: number, gloss?: number, roughness?: number) => Shape}
 */
export const sponge = (
  radius,
  [x, floor, z],
  turn,
  levels,
  color,
  material,
  gloss = 0,
  roughness = 0,
) => ({
  ...sphere(
    radius,
    [x, floor + SPONGE_HALF * radius, z],
    color,
    material,
    gloss,
    roughness,
  ),
  shape: SPONGE,
  turn,
  level: levels,
});

/**
 * A Mandelbulb of this power, in a ball of `radius` around `center`
 * @type {(radius: number, center: number[], turn: number, power: number, color: number[], material: number, gloss?: number, roughness?: number) => Shape}
 */
export const mandelbulb = (
  radius,
  center,
  turn,
  power,
  color,
  material,
  gloss = 0,
  roughness = 0,
) => ({
  ...sphere(radius, center, color, material, gloss, roughness),
  shape: MANDELBULB,
  turn,
  level: power,
});

export const fractalTypes = [
  {shape: SPONGE, name: 'Menger sponge', level: 4, min: 0, max: 6},
  {shape: MANDELBULB, name: 'Mandelbulb', level: 8, min: 3, max: 12},
  {shape: TETRA, name: 'Sierpinski tetrahedron', level: 5, min: 0, max: 8},
  {shape: OCTA, name: 'Octahedral snowflake', level: 5, min: 0, max: 8},
  {shape: FLAKE, name: 'Sphereflake', level: 4, min: 1, max: 6},
  {shape: JULIA, name: 'Quaternion Julia', level: 12, min: 6, max: 18},
];
/** @param {Shape} o */
export const isSolid = (o) => o.shape >= BOX && o.shape <= TORUS;
/** @param {Shape} o */
export const isFractal = (o) =>
  o.shape === SPONGE ||
  o.shape === MANDELBULB ||
  (o.shape >= TETRA && o.shape <= JULIA);
/** Escape-time fractals lack a reliable interior for refraction.
 * @param {Shape} o */
export const opaqueOnly = (o) => o.shape === MANDELBULB || o.shape === JULIA;

/** @type {(type: typeof fractalTypes[number], radius:number, floor:number[], turn:number)=>Shape} */
export function fractal(type, radius, floor, turn) {
  const o = {
    ...sphere(radius, [...floor], [0.97, 0.69, 0.36], MIRROR, 0, 0.105),
    shape: type.shape,
    level: type.level,
    turn,
  };
  o.center[1] += radius * bottomOf(o);
  return o;
}

/**
 * Teapots, diamonds and fractals: shapes that fit in a ball of their
 * radius, turned around the vertical, which the shader tests after the
 * others
 * @type {(o: Shape) => boolean}
 */
export const isBounded = (o) =>
  o.shape === TEAPOT || o.shape === DIAMOND || isFractal(o) || isSolid(o);

/**
 * How far below its center a shape's lowest point is, as a fraction of its
 * radius, for keeping things on the floor as they change size
 * @type {(o: Shape) => number}
 */
export const bottomOf = (o) => {
  if (o.shape === TETRA) return 0.57;
  if (o.shape === OCTA) return 0.99;
  if (o.shape === FLAKE) return 0.66 - 0.33 / 3 ** o.level;
  if (o.shape === JULIA) return 0.645;
  if (isSolid(o)) {
    const [x, y, z, b] = o.dimensions;
    const a = (o.tilt * Math.PI) / 180;
    return (
      b +
      (y - b) * Math.abs(Math.cos(a)) +
      ((o.shape === BOX ? z : x) - b) * Math.abs(Math.sin(a))
    );
  }
  return o.shape === TEAPOT
    ? -TEAPOT_BOTTOM
    : o.shape === DIAMOND
      ? -DIAMOND_BOTTOM
      : o.shape === SPONGE
        ? SPONGE_HALF
        : o.shape === MANDELBULB
          ? BULB_BOTTOM
          : 1;
};

/**
 * A teapot's, diamond's or fractal's own x, y and z axes in the world: y is up, and it's turned
 * around it
 * @type {(turn: number, tilt?: number) => number[][]}
 */
export const ownAxes = (turn, tilt = 0) => {
  const t = (tilt * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t);
  const a = (turn * Math.PI) / 180;
  return [
    [Math.cos(a), 0, -Math.sin(a)],
    [s * Math.sin(a), c, s * Math.cos(a)],
    [c * Math.sin(a), -s, c * Math.cos(a)],
  ];
};

/**
 * A rectangle facing `normal`, spanning halfWidth along u (which must be
 * perpendicular to the normal) and halfHeight along normal × u, with a
 * round hole of radius `hole` in its middle.
 * @type {(center: number[], normal: number[], u: number[], halfWidth: number, halfHeight: number, color: number[], options?: {finish?: number, textureScale?: number, material?: number, gloss?: number, roughness?: number, oneSided?: boolean, hole?: number}) => Shape} */
export const plate = (
  center,
  normal,
  u,
  halfWidth,
  halfHeight,
  color,
  {
    material = DIFFUSE,
    gloss = 0,
    roughness = 0,
    finish = 0,
    textureScale = 1,
    oneSided = false,
    hole = 0,
  } = {},
) => ({
  shape: PLATE,
  finish,
  textureScale,
  center,
  radius: 0,
  normal,
  u,
  v: cross(normal, u),
  halfWidth,
  halfHeight,
  turn: 0,
  level: 0,
  tilt: 0,
  dimensions: [0, 0, 0, 0],
  color,
  material,
  gloss,
  roughness,
  ior: 1.5,
  haze: 0,
  hole,
  oneSided,
  sky: false,
});

/**
 * A sky dome: a light so big and high that it covers the sky, colored by
 * the scene's sky, and as bright on average as brightness
 * @type {(radius: number, center: number[], brightness: number) => Shape}
 */
export const skyDome = (radius, center, brightness) => ({
  ...sphere(radius, center, [brightness, brightness, brightness], LIGHT),
  sky: true,
});

/**
 * Packs shapes into the `Shape` structs of the `objects` buffer in shaders/geometry.js:
 * eight vec4s per shape. Plates' radius is a ball's of the same area, for
 * lightGuess. Teapots', diamonds' and fractals' u, v and normal are their
 * own x, y and z axes, and fractals' level is in halfWidth's place.
 * Glass, which has no gloss coat, has its ior in gloss's place, and its haze
 * in sky's. Plates, which are never skies or inside anything, have their
 * hole there instead.
 * @type {(objects: Shape[]) => Float32Array} */
export const packObjects = (objects) =>
  new Float32Array(
    objects.flatMap((s, i) => {
      const [u, v, normal] = isBounded(s)
        ? ownAxes(s.turn, s.tilt)
        : [s.u, s.v, s.normal];
      return [
        ...s.center,
        s.shape === PLATE
          ? Math.sqrt((4 * s.halfWidth * s.halfHeight) / Math.PI)
          : s.radius,
        ...[...normal, s.shape],
        ...[...u, isFractal(s) ? s.level : s.halfWidth],
        ...[...v, s.halfHeight],
        ...[...s.color, s.material],
        ...[
          s.material === GLASS ? s.ior : s.gloss,
          s.roughness,
          +s.oneSided,
          s.shape === PLATE ? s.hole : s.material === GLASS ? s.haze : +s.sky,
        ],
        s.finish,
        s.textureScale,
        s.id ?? i,
        0,
        ...s.dimensions,
      ];
    }),
  );

/**
 * Translate before rounding for GPU upload. The bulb has no box dimensions,
 * so use those four spare floats for the eye in unit-ball coordinates and
 * a flag. Small lens, march and bounce offsets then stay in a local frame.
 * @param {Shape[]} objects
 * @param {number[]} eye
 */
export const relativeToEye = (objects, eye) =>
  objects.map((obj) => {
    const center = obj.center.map((c, i) => c - eye[i]);
    if (obj.shape !== MANDELBULB) return {...obj, center};
    const local = ownAxes(obj.turn, obj.tilt).map(
      (axis) => -dot(axis, center) / obj.radius,
    );
    return {...obj, center, dimensions: [...local, 1]};
  });

/** Objects per leaf of the objects' hierarchy */
const OBJECT_LEAF = 1;
/** The most a leaf can hold: its node's four index vec4s, one index in each channel */
const MAX_OBJECT_LEAF = 16;

/**
 * A hierarchy of boxes around the balls and plates (the first `count`
 * objects), as `Shape` structs to go after the objects in the same buffer:
 * box min with `left` in w, box max with how many objects a leaf has in w
 * (0 for others), then a leaf's objects' indexes. See intersect in
 * shaders/geometry.js.
 * @type {(objects: Shape[], count: number) => Float32Array} */
export const packHierarchy = (objects, count) => {
  const items = objects.slice(0, count).map((s, index) => {
    const reach =
      s.shape === SPHERE
        ? [s.radius, s.radius, s.radius]
        : [0, 1, 2].map(
            (a) =>
              Math.abs(s.u[a]) * s.halfWidth + Math.abs(s.v[a]) * s.halfHeight,
          );
    // A little extra, so rounding never misses a flat plate's box
    const pad = 1e-3;
    return {
      index,
      min: s.center.map((c, a) => c - reach[a] - pad),
      max: s.center.map((c, a) => c + reach[a] + pad),
      centroid: s.center,
    };
  });
  const nodes = buildHierarchy(items, OBJECT_LEAF, MAX_OBJECT_LEAF);
  const data = new Float32Array(nodes.length * 32);
  const asU32 = new Uint32Array(data.buffer);
  for (const [i, node] of nodes.entries()) {
    data.set(node.min, i * 32);
    asU32[i * 32 + 3] = node.left;
    data.set(node.max, i * 32 + 4);
    asU32[i * 32 + 7] = node.count;
    for (let k = 0; k < node.count; k++) {
      asU32[i * 32 + 8 + k] = items[node.first + k].index;
    }
  }
  return data;
};

/**
 * The closest shape a ray (from o in unit direction d) hits, as its index in
 * objects (-1 for none) and the distance to it (Infinity for none). Matches
 * `intersect` in shaders/geometry.js.
 * @type {(objects: Shape[], o: number[], d: number[]) => {index: number, t: number}} */
export const hitObject = (objects, o, d) => {
  let closest = Infinity;
  let index = -1;
  for (const [i, s] of objects.entries()) {
    if (s.sky && s.id === -1) continue;
    const p = s.center.map((c, i) => c - o[i]);
    let t;
    if (s.shape === SPHERE) {
      const b = dot(p, d);
      const det = b * b - dot(p, p) + s.radius * s.radius;
      if (det < 0) continue;
      t = b - Math.sqrt(det);
      if (t <= 0) t = b + Math.sqrt(det);
    } else if (isBounded(s)) {
      // In its own space, where it fits in a unit ball
      const axes = ownAxes(s.turn, s.tilt);
      const rel = p.map((x) => -x / s.radius);
      const ownO = axes.map((a) => dot(rel, a));
      const ownD = axes.map((a) => dot(d, a) / s.radius);
      if (isFractal(s) || isSolid(s)) {
        const tolerance =
          s.shape === MANDELBULB
            ? 4e-7 * s.radius
            : s.shape === JULIA
              ? Math.max(0.00025, 0.0002 * s.radius)
              : 0.00025;
        t = hitFractal(
          ownO,
          ownD,
          (p) => boundedDistance(s, p),
          tolerance,
          s.shape === MANDELBULB ? BULB_STRIDE : 1,
        );
      } else t = (s.shape === TEAPOT ? hitTeapot : hitDiamond)(ownO, ownD);
    } else {
      const facing = dot(d, s.normal);
      if (facing === 0 || (s.oneSided && facing > 0)) continue;
      t = dot(p, s.normal) / facing;
      const h = d.map((x, i) => x * t - p[i]);
      if (
        Math.abs(dot(h, s.u)) > s.halfWidth ||
        Math.abs(dot(h, s.v)) > s.halfHeight ||
        dot(h, h) < s.hole * s.hole
      ) {
        continue;
      }
    }
    if (t > 0 && t < closest) {
      closest = t;
      index = i;
    }
  }
  return {index, t: closest};
};

/**
 * Outer half sizes in world units. Round solids use x for outer radius,
 * y for half height (tube radius for rings). Store in unit ball space
 * so resizing scales the bevel along with the object.
 * @type {(shape:number,center:number[], half:number[], bevel:number, color:number[], material:number, roughness?:number,turn?:number,tilt?:number)=>Shape}
 */
export function solid(
  shape,
  center,
  [x, y, z = x],
  bevel,
  color,
  material,
  roughness = 0.08,
  turn = 0,
  tilt = 0,
) {
  const radius =
    1.01 *
    (shape === BOX
      ? Math.hypot(x, y, z)
      : shape === TORUS
        ? x
        : shape === CAPSULE
          ? y
          : Math.hypot(x, y));
  const b =
    shape === TORUS
      ? y
      : shape === CAPSULE
        ? x
        : Math.min(x, y, z, Math.max(0, bevel));
  return {
    ...sphere(
      radius,
      center,
      color,
      material,
      material === DIFFUSE ? 1 : 0,
      roughness,
    ),
    shape,
    turn,
    tilt,
    dimensions: [x, y, z, b].map((v) => v / radius),
  };
}

/** Same signed distances as boundedDistance in the shader, for picking.
 * @type {(o:Shape,p:number[])=>number} */
function solidDistance(o, p) {
  const [x, y, z, b] = o.dimensions;
  const radial = Math.hypot(p[0], p[2]) - x + b;
  if (o.shape === TORUS) return Math.hypot(radial, p[1]) - b;
  const q = [Math.abs(p[1]) - y + b];
  if (o.shape === BOX) q.push(Math.abs(p[0]) - x + b, Math.abs(p[2]) - z + b);
  else q.push(radial);
  return (
    Math.hypot(...q.map((v) => Math.max(0, v))) +
    Math.min(0, Math.max(...q)) -
    b
  );
}

/**
 * How far world point p is from bounded shape s's surface, at most, in
 * world units
 * @type {(s: Shape, p: number[]) => number}
 */
export const distanceTo = (s, p) => {
  const rel = p.map((x, i) => (x - s.center[i]) / s.radius);
  const own = ownAxes(s.turn, s.tilt).map((a) => dot(rel, a));
  return boundedDistance(s, own) * s.radius;
};

/** Match the shader's distance query for selection and depth of field.
 * @type {(s:Shape,p:number[])=>number} */
function boundedDistance(s, p) {
  if (isSolid(s)) return Math.abs(solidDistance(s, p));
  if (s.shape === MANDELBULB)
    return (
      bulbDistance(
        p.map((x) => x * BULB_REACH),
        s.level,
      ) / BULB_REACH
    );
  if (s.shape === SPONGE)
    return (
      spongeDistance(
        p.map((x) => x / SPONGE_HALF),
        s.level,
      ) * SPONGE_HALF
    );
  return foldedDistance(s.shape, p, s.level);
}
