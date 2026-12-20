// Planet navigation. A drag owns one subject and one operation from press
// to release. Picking happens before movement, never on every drag frame.
import {
  camera,
  cameraBasis,
  cameraMoved,
  planet,
  pointerRay,
  resetCamera,
  saveCamera,
  setFrame,
  viewZoom,
} from './camera.js';
import {restart} from './renderer.js';
import {distanceTo, hitObject} from './shapes.js';
import {settings} from './settings.js';
import {dot, normalize, sub} from './vec.js';
import {align, around, grabRotation, offset} from './navigation.js';
import * as world from './world.js';

const canvas = /** @type {HTMLCanvasElement} */ (
  document.querySelector('canvas')
);
const bar = /** @type {HTMLElement} */ (document.querySelector('#navigation'));
const back = /** @type {HTMLButtonElement} */ (bar.querySelector('#back'));
const help = /** @type {HTMLElement} */ (bar.querySelector('#navHelp'));
const marker = /** @type {HTMLElement} */ (document.querySelector('#anchor'));
const tools = bar.querySelectorAll('button[data-mode]');
let mode = 'look';
let globe = false;
let wheelTime = -Infinity;
let tap = {time: -Infinity, x: 0, y: 0};
function showHelp(open = false) {
  help.hidden = !open;
  bar.querySelector('#helpToggle')?.setAttribute('aria-expanded', String(open));
}
const snapshot = () => ({camera: structuredClone(camera), mode, globe});
/** @type {ReturnType<typeof snapshot>[]} */
const history = [];
function update() {
  bar.hidden = !planet();
  back.disabled = !history.length;
  for (const button of tools)
    button.setAttribute(
      'aria-pressed',
      String(button.getAttribute('data-mode') === mode),
    );
}
export function resetNavigation() {
  history.length = 0;
  wheelTime = -Infinity;
  tap.time = -Infinity;
  mode = 'look';
  globe = false;
  showHelp();
  finishDrag();
  update();
}
export function remember() {
  wheelTime = -Infinity;
  tap.time = -Infinity;
  marker.hidden = true;
  history.push(snapshot());
  if (history.length > 60) history.shift();
  update();
}
export function previousView() {
  showHelp();
  const saved = history.pop();
  if (!saved) return;
  wheelTime = -Infinity;
  tap.time = -Infinity;
  marker.hidden = true;
  Object.assign(camera, saved.camera);
  mode = saved.mode;
  globe = saved.globe;
  update();
  cameraMoved();
}
export function home() {
  if (planet()) remember();
  mode = 'look';
  globe = false;
  resetCamera();
  update();
}
function overview() {
  showHelp();
  const body = planet();
  if (!body) return;
  remember();
  const {position, forward, right} = cameraBasis();
  const radial = sub(position, body.center);
  const dir = Math.hypot(...radial) > 0 ? normalize(radial) : [0, 1, 0];
  const inward = dir.map((x) => -x);
  const half = Math.atan(
    viewZoom() * 0.5 * Math.min(1, canvas.clientWidth / canvas.clientHeight),
  );
  const radius = body.radius / Math.sin(half);
  camera.focus = radius - 0.75 * body.radius;
  setFrame(
    offset(body.center, dir, radius),
    inward,
    align(forward, inward)(right),
    camera.focus,
  );
  globe = true;
  mode = 'orbit';
  update();
  cameraMoved();
}
back.onclick = previousView;
bar.querySelector('#globe')?.addEventListener('click', overview);
bar
  .querySelector('#helpToggle')
  ?.addEventListener('click', () => showHelp(help.hidden));
for (const button of tools)
  button.addEventListener('click', () => {
    showHelp();
    mode = button.getAttribute('data-mode') || 'look';
    globe = false;
    update();
  });

/** @param {number} x @param {number} y */
function pick(x, y) {
  const ray = pointerRay(x, y);
  const {index, t} = hitObject(world.gpuObjects, ray.position, ray.d);
  const hit = world.gpuObjects[index];
  const found =
    !!hit && !hit.sky && hit.id !== world.scene.sun && Number.isFinite(t);
  const depth = found ? t * dot(ray.forward, ray.d) : camera.distance;
  return {
    ...ray,
    found,
    depth,
    point: offset(ray.position, ray.d, depth / dot(ray.forward, ray.d)),
  };
}

/** Limit a translation to the first ridge, even across a thin branch.
 * @param {number[]} from @param {number[]} to */
function clearFraction(from, to) {
  const body = planet();
  const path = sub(to, from);
  const length = Math.hypot(...path);
  if (!body || !length) return 1;
  const margin = body.radius * 0.000003;
  const gap = distanceTo(body, from);
  if (length + margin < gap * 0.4) return 1;
  const {t} = hitObject([body], from, normalize(path));
  if (gap <= margin && distanceTo(body, to) > gap) return 1;
  return Math.max(0, Math.min(1, (t - margin) / length));
}

/** @param {number} x @param {number} y @param {boolean} approach */
export function frame(x, y, approach, alreadySaved = false) {
  const hit = pick(x, y);
  if (!hit.found) return;
  if (!alreadySaved) remember();
  const {position, forward, right} = cameraBasis();
  const t = Math.hypot(...sub(hit.point, position));
  const body = planet();
  const travel = approach
    ? globe && body
      ? Math.max(t * 0.6, t - body.radius * 0.09)
      : t * 0.6
    : 0;
  const step =
    travel * clearFraction(position, offset(position, hit.d, travel));
  camera.focus = t - step;
  setFrame(
    offset(position, hit.d, step),
    hit.d,
    align(forward, hit.d)(right),
    camera.focus,
  );
  if (globe) mode = 'look';
  globe = false;
  update();
  cameraMoved();
}

/** The first click focuses immediately. A second click reuses the
 * pre-focus checkpoint so one Back restores the entire composition.
 * @param {PointerEvent} e */
export function tapAt(e) {
  const x = e.offsetX,
    y = e.offsetY;
  const twice =
    !e.shiftKey &&
    e.timeStamp - tap.time < 400 &&
    Math.hypot(x - tap.x, y - tap.y) < 8;
  tap.time = -Infinity;
  if (e.shiftKey || twice) return frame(x, y, twice, twice);
  const hit = pick(x, y);
  if (!hit.found) return;
  remember();
  tap = {x, y, time: e.timeStamp};
  camera.focus = hit.depth;
  saveCamera();
  if (settings.dof > 0) restart();
  marker.style.left = e.clientX + 'px';
  marker.style.top = e.clientY + 'px';
  marker.hidden = false;
  window.setTimeout(() => {
    if (!action && tap.time === e.timeStamp) marker.hidden = true;
  }, 350);
}

let action = '';
let depth = 1;
let pivot = [0, 0, 0];
let started = false;
/** @param {PointerEvent} e */
export function beginDrag(e) {
  showHelp();
  marker.hidden = true;
  action = e.altKey ? 'orbit' : e.shiftKey || e.button > 0 ? 'slide' : mode;
  const hit = pick(e.offsetX, e.offsetY);
  depth = globe && action === 'orbit' ? camera.distance : hit.depth;
  const body = planet();
  pivot = globe && body && action === 'orbit' ? body.center : hit.point;
  marker.style.left =
    (globe && action === 'orbit' ? canvas.clientWidth / 2 : e.clientX) + 'px';
  marker.style.top =
    (globe && action === 'orbit' ? canvas.clientHeight / 2 : e.clientY) + 'px';
  started = false;
}
export function finishDrag() {
  marker.hidden = true;
  action = '';
}
function startMoving() {
  if (started) return;
  started = true;
  remember();
  if (action !== 'orbit') globe = false;
  if (action === 'orbit') marker.hidden = false;
}
/** @param {{x:number,y:number}} last @param {{x:number,y:number}} now */
export function drag(last, now) {
  if (!action) return;
  const dx = now.x - last.x,
    dy = now.y - last.y;
  if (!dx && !dy) return;
  startMoving();
  const basis = cameraBasis();
  const {position, forward, right, up} = basis;
  if (action === 'look') {
    // Rotate the new sightline back onto the original world ray. This
    // keeps an off-centre point under the mouse even with a wide lens.
    const rotate = grabRotation(
      pointerRay(now.x, now.y).d,
      pointerRay(last.x, last.y).d,
      forward,
    );
    setFrame(position, rotate(forward), rotate(right));
  } else if (action === 'slide') {
    const scale = (depth * viewZoom()) / canvas.clientHeight;
    const target = offset(offset(position, right, -dx * scale), up, dy * scale);
    setFrame(
      offset(position, sub(target, position), clearFraction(position, target)),
      forward,
      right,
    );
  } else {
    const scale = Math.PI / Math.min(canvas.clientWidth, canvas.clientHeight);
    const next = around(basis, pivot, dx * scale, dy * scale);
    if (!globe && clearFraction(position, next.position) < 1) return;
    setFrame(next.position, next.forward, next.right, depth);
    camera.focus = depth;
  }
  cameraMoved();
}

/** @param {number} x @param {number} y @param {number} factor */
export function zoom(x, y, factor) {
  if (factor === 1) return;
  const now = performance.now();
  if (now - wheelTime > 450) remember();
  wheelTime = now;
  const hit = pick(x, y);
  const {position, forward, right} = cameraBasis();
  const path = sub(hit.point, position);
  const amount =
    (1 - factor) * clearFraction(position, offset(position, path, 1 - factor));
  if (!amount || hit.depth * (1 - amount) < 1e-7) return;
  camera.focus = hit.depth * (1 - amount);
  setFrame(offset(position, path, amount), forward, right, camera.focus);
  if (globe) {
    mode = 'look';
    globe = false;
    update();
  }
  cameraMoved();
}

/** Two fingers slide and dolly about one fixed depth, just like a mouse.
 * @param {{x:number,y:number}} mid @param {number} dx @param {number} dy @param {number} factor */
export function pinch(mid, dx, dy, factor) {
  if (action !== 'pinch') {
    action = 'pinch';
    started = false;
    depth = pick(mid.x, mid.y).depth;
    if (globe) mode = 'look';
  }
  startMoving();
  const {position, forward, right, up} = cameraBasis();
  const {d} = pointerRay(mid.x, mid.y);
  const scale = (depth * factor * viewZoom()) / canvas.clientHeight;
  const target = offset(
    offset(
      offset(position, d, (depth * (1 - factor)) / dot(forward, d)),
      right,
      -dx * scale,
    ),
    up,
    dy * scale,
  );
  const amount = clearFraction(position, target);
  depth *= 1 + (factor - 1) * amount;
  camera.focus = depth;
  setFrame(
    offset(position, sub(target, position), amount),
    forward,
    right,
    depth,
  );
  cameraMoved();
}
