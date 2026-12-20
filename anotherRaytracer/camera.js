// The orbit camera: where it is, the rays through the canvas, and keeping it
// in the URL.

import {restart} from './renderer.js';
import {saveParamSoon, settings, urlParams} from './settings.js';
import {distanceTo} from './shapes.js';
import {cross, dot, normalize} from './vec.js';
import {detailScale, objects, scene, selectedOnGpu} from './world.js';

const canvas = /** @type {HTMLCanvasElement} */ (
  document.querySelector('canvas')
);

/** Orbits target. `focus` is the distance that depth of field keeps sharp. */
export const camera = {
  /**
   * Which way is up: the world's y, or on a planet, away from its center
   * below the target, so its horizon is level wherever you are. Yaw and
   * pitch are measured from it.
   */
  up: [0, 1, 0],
  target: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  /** Clockwise image rotation in degrees, relative to the local horizon. */
  roll: 0,
  distance: 1,
  focus: 1,
};

/**
 * The camera as the URL keeps it: target, yaw, pitch, distance and focus.
 * The target to a ten-thousandth of the distance, so close-ups stay put.
 */
const cameraParam = () => {
  const places = Math.max(3, 4 - Math.floor(Math.log10(camera.distance)));
  return [
    ...camera.target.map((x) => x.toFixed(places)),
    ...[camera.yaw, camera.pitch].map((x) => x.toFixed(5)),
    ...[camera.distance, camera.focus].map((x) => x.toPrecision(5)),
  ]
    .map(Number)
    .join('_');
};
/** cameraParam for the scene's own camera, which the URL leaves out */
let sceneCamera = '';

/** Call whenever the camera changes */
export const cameraMoved = () => {
  relevel();
  restart(true);
  saveCamera();
};

/** Puts the camera in the URL once it stops moving */
export const saveCamera = () => {
  saveParamSoon('roll', () =>
    camera.roll ? String(+camera.roll.toFixed(5)) : null,
  );
  saveParamSoon('camera', () => {
    const value = cameraParam();
    return value === sceneCamera ? null : value;
  });
};

/** The scene's planet, the object its atmosphere is around, if it has one */
export const planet = () =>
  scene.atmosphere && objects[scene.atmosphere.around];

/** Up at a point: away from the planet's center, or the world's y */
const upAt = (/** @type {number[]} */ p) => {
  const o = planet();
  const away = o && p.map((x, i) => x - o.center[i]);
  return away && Math.hypot(...away) > 0 ? normalize(away) : [0, 1, 0];
};

/**
 * Directions along the ground for up: z and x when up is the world's y, so
 * yaw and pitch mean what they always have there
 */
const groundAxes = (/** @type {number[]} */ up) => {
  const ref = Math.abs(up[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0];
  const z = normalize(ref.map((r, i) => r - up[i] * dot(ref, up)));
  return {x: cross(up, z), z};
};

/** Points the camera back along `back` from the target, from up's point of view */
const aim = (/** @type {number[]} */ back) => {
  const {x, z} = groundAxes(camera.up);
  camera.pitch = Math.atan2(
    dot(back, camera.up),
    Math.hypot(dot(back, x), dot(back, z)),
  );
  camera.yaw = Math.atan2(dot(back, x), dot(back, z));
};

/**
 * On a planet, turns up to point away from its center below the target,
 * keeping the view's direction, so the horizon levels out as you move
 * around it. True if that changed the view (its roll).
 */
export const relevel = () => {
  const up = upAt(camera.target);
  if (dot(up, camera.up) > 1 - 1e-12) return false;
  const {forward} = cameraBasis();
  camera.up = up;
  aim(forward.map((f) => -f));
  return true;
};

/** Moves the camera to the scene's own view */
export const resetCamera = () => {
  const {position, target} = scene.camera;
  const offset = position.map((p, i) => p - target[i]);
  camera.roll = 0;
  camera.target = [...target];
  camera.distance = Math.hypot(...offset);
  camera.up = upAt(target);
  aim(offset.map((x) => x / camera.distance));
  camera.focus = scene.camera.focus ?? camera.distance;
  sceneCamera = cameraParam();
  restart();
  saveCamera();
};

/** Moves the camera to where the URL has it, if it does */
export const loadCamera = () => {
  const roll = Number(urlParams.get('roll'));
  camera.roll = Number.isFinite(roll) ? Math.max(-180, Math.min(180, roll)) : 0;
  const values = urlParams.get('camera')?.split('_').map(Number);
  if (values?.length !== 7 || !values.every(isFinite)) return;
  camera.target = values.slice(0, 3);
  camera.up = upAt(camera.target);
  [camera.yaw, camera.pitch, camera.distance, camera.focus] = values.slice(3);
  cameraMoved();
};

/**
 * The image's height at distance 1. Scenes are framed for landscape screens
 * by their height, which would crop most of the scene on a phone held
 * upright, so narrow screens show at least as much width as a 5:4 one.
 */
export const viewZoom = () =>
  2 *
  Math.tan((settings.fov * Math.PI) / 360) *
  Math.max(1, 1.25 / (canvas.clientWidth / canvas.clientHeight));

/**
 * The scene's sun, if it has one, as seen from the target: how high above
 * the horizon it is, and how far right of the way the camera faces, in
 * degrees. Setting them moves the sun around the target, keeping its
 * distance, so the sun stays put in the world as the camera moves on.
 */
export const sunView = {
  // Angular diameter. Preserve irradiance on a sun-facing plane as the
  // disc grows: its projected solid angle is pi * (radius / distance)^2.
  get diameter() {
    const sun = scene.sun === undefined ? null : objects[scene.sun];
    if (!sun) return 0;
    const far = Math.hypot(...sun.center.map((c, i) => c - camera.target[i]));
    return (Math.asin(Math.min(1, sun.radius / far)) * 360) / Math.PI;
  },
  set diameter(degrees) {
    const {sun} = sunFrame();
    if (!sun || !(degrees > 0 && degrees < 180)) return;
    const far = Math.hypot(...sun.center.map((c, i) => c - camera.target[i]));
    const radius = far * Math.sin((degrees * Math.PI) / 360);
    if (!radius) return;
    sun.color = sun.color.map((c) => c * (sun.radius / radius) ** 2);
    sun.radius = radius;
  },
  get height() {
    const {dir, up} = sunFrame();
    return dir
      ? (Math.asin(Math.max(-1, Math.min(1, dot(dir, up)))) * 180) / Math.PI
      : 0;
  },
  set height(degrees) {
    placeSun(degrees, sunView.turn);
  },
  get turn() {
    const {dir, ahead, right} = sunFrame();
    return dir
      ? (Math.atan2(dot(dir, right), dot(dir, ahead)) * 180) / Math.PI
      : 0;
  },
  set turn(degrees) {
    placeSun(sunView.height, degrees);
  },
};

/** The sun's direction from the target, and the ground's axes there: up, ahead and right */
const sunFrame = () => {
  const sun = scene.sun === undefined ? null : objects[scene.sun];
  const up = upAt(camera.target);
  const {forward} = cameraBasis();
  const level = forward.map((f, i) => f - up[i] * dot(forward, up));
  // Looking straight down, the ground's own axes stand in for ahead
  const ahead =
    Math.hypot(...level) > 1e-6 ? normalize(level) : groundAxes(up).z;
  const right = cross(ahead, up);
  const dir = sun && normalize(sun.center.map((c, i) => c - camera.target[i]));
  return {sun, dir, up, ahead, right};
};

const placeSun = (/** @type {number} */ height, /** @type {number} */ turn) => {
  const {sun, up, ahead, right} = sunFrame();
  if (!sun) return;
  const far = Math.hypot(...sun.center.map((c, i) => c - camera.target[i]));
  const [h, t] = [height, turn].map((d) => (d * Math.PI) / 180);
  sun.center = camera.target.map(
    (c, i) =>
      c +
      far *
        (Math.cos(h) * (Math.cos(t) * ahead[i] + Math.sin(t) * right[i]) +
          Math.sin(h) * up[i]),
  );
};

/** Put the sun on a sightline while preserving its distance from the target. */
export const aimSun = (/** @type {number[]} */ d) => {
  const {sun} = sunFrame();
  if (!sun) return;
  const {position, forward} = cameraBasis();
  const far = Math.hypot(...sun.center.map((c, i) => c - camera.target[i]));
  const along = camera.distance * dot(forward, d);
  const det = far * far - camera.distance ** 2 + along ** 2;
  if (det < 0) return;
  sun.center = position.map((p, i) => p + d[i] * (along + Math.sqrt(det)));
};

/** Camera position and unit forward, right and up vectors */
export const cameraBasis = () => {
  const {target, yaw, pitch, distance} = camera;
  const {x, z} = groundAxes(camera.up);
  const back = camera.up.map(
    (u, i) =>
      Math.cos(pitch) * (Math.sin(yaw) * x[i] + Math.cos(yaw) * z[i]) +
      Math.sin(pitch) * u,
  );
  const position = target.map((t, i) => t + back[i] * distance);
  const forward = back.map((b) => -b);
  // Cross(forward, up) degenerates when looking straight down at the globe.
  const level = x.map((v, i) => v * Math.cos(yaw) - z[i] * Math.sin(yaw));
  const vertical = cross(level, forward);
  const angle = (camera.roll * Math.PI) / 180;
  const right = level.map(
    (r, i) => r * Math.cos(angle) + vertical[i] * Math.sin(angle),
  );
  const up = cross(right, forward);
  return {position, forward, right, up};
};

/**
 * How many times the camera's height above the ground an atmosphere's scale
 * height may be, at most
 */
const HAZE_HEIGHTS = 4;

/**
 * The scene's atmosphere, if it has one, around the object it's around,
 * wherever that is now and however big: its center, scale height and base
 * radius, as Params' atmosphere and atmosphereBase, and the fog's density
 * at its base. All 0 without one.
 *
 * A fractal planet has landscapes at every size, so its air shrinks to fit
 * the one in view: once the camera is lower than HAZE_HEIGHTS scale heights,
 * the atmosphere is as it would be around a planet that much smaller, its
 * scale height HAZE_HEIGHTS times the camera's height, and as many scale
 * heights from the camera to its base, and denser in proportion, so things
 * the same number of camera heights away fade alike.
 */
const atmosphere = () => {
  const o = planet();
  if (!scene.atmosphere || !o) return {air: [0, 0, 0, 0, 0], fog: settings.fog};
  const physical = scene.atmosphere.height * o.radius;
  const base = scene.atmosphere.base * o.radius;
  const {position} = cameraBasis();
  const fromCenter = Math.hypot(...position.map((p, i) => p - o.center[i]));
  const ground = Math.max(distanceTo(o, position), 1e-9 * o.radius);
  const height = Math.min(physical, HAZE_HEIGHTS * ground);
  const shrink = height / physical;
  return {
    air: [...o.center, height, fromCenter - (fromCenter - base) * shrink],
    fog: settings.fog / shrink,
  };
};

/** What the renderer needs to draw a frame from here */
export const frameView = () => ({
  ...cameraBasis(),
  zoom: viewZoom(),
  lensRadius: settings.dof * camera.focus,
  focus: camera.focus,
  detailScale,
  gathers: scene.gathers ?? 1,
  selected: selectedOnGpu(),
  planetId: planet() ? (scene.atmosphere?.around ?? -1) : -1,
  ...atmosphere(),
});

/** The ray from the camera through a point on the canvas, in CSS pixels */
export const pointerRay = (
  /** @type {number} */ x,
  /** @type {number} */ y,
) => {
  const {position, forward, right, up} = cameraBasis();
  const zoom = viewZoom();
  const aspect = canvas.clientWidth / canvas.clientHeight;
  const u = (x / canvas.clientWidth - 0.5) * zoom * aspect;
  const v = (0.5 - y / canvas.clientHeight) * zoom;
  const d = normalize(forward.map((f, i) => f + right[i] * u + up[i] * v));
  return {position, forward, d};
};

/**
 * Encode a full screen frame in the existing horizon-relative URL format.
 * When the local vertical changes, compensate with roll so the image stays
 * put. This also handles passing directly over a pole or looking straight down.
 * @param {number[]} position
 * @param {number[]} forward
 * @param {number[]} right
 */
export function setFrame(position, forward, right, depth = camera.distance) {
  camera.distance = depth;
  camera.target = position.map((p, i) => p + forward[i] * depth);
  camera.up = upAt(camera.target);
  aim(forward.map((f) => -f));
  camera.roll = 0;
  const base = cameraBasis();
  camera.roll =
    (Math.atan2(dot(right, base.up), dot(right, base.right)) * 180) / Math.PI;
}

/** Pans so the scene moves dx, dy CSS pixels with the pointer */
export const pan = (/** @type {number} */ dx, /** @type {number} */ dy) => {
  const {right, up} = cameraBasis();
  const perPixel = (camera.distance * viewZoom()) / canvas.clientHeight;
  camera.target = camera.target.map(
    (t, i) => t + (-right[i] * dx + up[i] * dy) * perPixel,
  );
};

/** Zooms by factor, toward the target */
export const zoomBy = (/** @type {number} */ factor) => {
  camera.distance *= factor;
  // Moving toward the target, keep the same thing in focus
  camera.focus *= factor;
};

/**
 * Moves the camera a factor of the way toward a point t along direction d
 * from it, such as what's under the pointer, without turning: zooming in
 * on it, ever closer
 */
export const zoomToward = (
  /** @type {number[]} */ d,
  /** @type {number} */ t,
  /** @type {number} */ factor,
) => {
  const {position, forward} = cameraBasis();
  const move = t * (1 - factor);
  const ahead = move * dot(forward, d);
  camera.distance = Math.max(camera.distance - ahead, t * factor * 0.5);
  camera.focus = Math.max(camera.focus - ahead, 1e-9);
  const moved = position.map((p, i) => p + d[i] * move);
  camera.target = moved.map((p, i) => p + forward[i] * camera.distance);
};

/** Orbits around the point `depth` ahead from now on, without moving */
export const pivotAt = (/** @type {number} */ depth) => {
  const {position, forward} = cameraBasis();
  camera.distance = depth;
  camera.target = position.map((p, i) => p + forward[i] * depth);
};

/** Translate a screen drag into the local horizon frame for yaw and pitch. */
const turn = (
  /** @type {number} */ dx,
  /** @type {number} */ dy,
  /** @type {number} */ scale,
) => {
  const angle = (camera.roll * Math.PI) / 180;
  const x = dx * Math.cos(angle) + dy * Math.sin(angle);
  const y = dy * Math.cos(angle) - dx * Math.sin(angle);
  camera.yaw -= x * scale;
  camera.pitch = Math.max(-1.5, Math.min(1.5, camera.pitch + y * scale));
};

/** Turns the camera where it stands, by dx, dy CSS pixels of dragging */
export const look = (/** @type {number} */ dx, /** @type {number} */ dy) => {
  const {position} = cameraBasis();
  const perPixel = viewZoom() / canvas.clientHeight;
  turn(dx, dy, perPixel);
  const {forward} = cameraBasis();
  camera.target = position.map((p, i) => p + forward[i] * camera.distance);
};

/** Moves the camera and what it orbits by right, up and forward amounts */
export const fly = (/** @type {number[]} */ [x, y, z]) => {
  const {forward, right, up} = cameraBasis();
  camera.target = camera.target.map(
    (t, i) => t + right[i] * x + up[i] * y + forward[i] * z,
  );
};

/** Orbits by dx, dy CSS pixels of dragging */
export const orbit = (/** @type {number} */ dx, /** @type {number} */ dy) => {
  turn(dx, dy, 0.005);
};
