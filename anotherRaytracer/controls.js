// Mouse, touch and keyboard: orbit, pan and zoom; click to select and focus;
// drag a selected ball or teapot; and the panel's shortcuts.

import {
  aimSun,
  planet,
  camera,
  cameraMoved,
  look,
  orbit,
  pan,
  pivotAt,
  pointerRay,
  saveCamera,
  zoomBy,
  zoomToward,
} from './camera.js';
import * as nav from './planet.js';
import {objectsEdited, removeSelected, select} from './editor.js';
import {brightnessChanged, displayChanged, nextScene} from './panel.js';
import {redraw, restart} from './renderer.js';
import {settings, toneCurves, view} from './settings.js';
import {PLATE, hitObject, isFractal} from './shapes.js';
import {dot} from './vec.js';
import * as world from './world.js';

const canvas = /** @type {HTMLCanvasElement} */ (
  document.querySelector('canvas')
);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/** Pointers that are down, by id, at their last position */
const pointers = new Map();
/**
 * What dragging does: 'orbit', 'pan', 'look' (turn in place), 'move' (the
 * selected object), 'straighten' (draw the new vertical), 'pinch' (two fingers: zoom and pan), or 'none' (after a
 * pinch, until every finger lifts, so the last one doesn't suddenly orbit)
 */
let dragMode = 'orbit';
let origin = {x: 0, y: 0};

// How far the pointer has moved since it went down, to tell clicks from drags
let dragged = 0;
/** While moving something: from where the pointer's ray meets its height to its center */
let grabOffset = [0, 0, 0];

/** Where a ray meets the level plane at height y, or null if it doesn't */
const meetLevel = (
  /** @type {number[]} */ o,
  /** @type {number[]} */ d,
  /** @type {number} */ y,
) => {
  const t = (y - o[1]) / d[1];
  return t > 0 && isFinite(t) ? o.map((x, i) => x + d[i] * t) : null;
};

// Draw over the canvas only. The guide never enters the render or export.
const guide = document.createElement('div');
guide.style.cssText =
  'position:fixed;pointer-events:none;height:2px;transform-origin:left center;background:white;box-shadow:0 0 3px black;z-index:10';
let startX = 0,
  startY = 0;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, {x: e.offsetX, y: e.offsetY});
  if (pointers.size === 2) {
    guide.remove();
    nav.finishDrag();
    dragMode = 'pinch';
    return;
  }
  if (pointers.size > 2) return;
  dragged = 0;
  origin = {x: e.offsetX, y: e.offsetY};
  if (e.shiftKey && e.altKey && e.button === 0) {
    dragMode = 'straighten';
    startX = e.clientX;
    startY = e.clientY;
    guide.style.left = startX + 'px';
    guide.style.top = startY - 1 + 'px';
    return;
  }
  if (planet() && !e.ctrlKey && !e.metaKey) {
    dragMode = 'planet';
    nav.beginDrag(e);
    return;
  }
  const turnInPlace = e.altKey;
  dragMode =
    e.shiftKey || e.button > 0 ? 'pan' : turnInPlace ? 'look' : 'orbit';
  // Dragging the selected ball or teapot moves it. Fractals are explored
  // by clicking them, so they move only with ctrl or ⌘ held.
  const o = world.objects[world.selected];
  const grab = e.ctrlKey || e.metaKey || (o && !isFractal(o));
  if (dragMode !== 'pan' && !e.altKey && o && o.shape !== PLATE && grab) {
    const {position, d} = pointerRay(e.offsetX, e.offsetY);
    const hit = hitObject(world.gpuObjects, position, d);
    const level = meetLevel(position, d, o.center[1]);
    if (world.gpuObjects[hit.index]?.id === world.selected && level) {
      dragMode = 'move';
      grabOffset = o.center.map((c, i) => c - level[i]);
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  const last = pointers.get(e.pointerId);
  if (!last) return;
  const now = {x: e.offsetX, y: e.offsetY};
  if (dragMode === 'pinch') {
    // Zoom by how far apart the two fingers are, and pan with their middle
    const [a, b] = [...pointers.values()];
    const before = {
      mid: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2},
      gap: Math.hypot(a.x - b.x, a.y - b.y),
    };
    pointers.set(e.pointerId, now);
    const [c, d] = [...pointers.values()];
    const gap = Math.hypot(c.x - d.x, c.y - d.y);
    if (planet() && gap > 0 && before.gap > 0)
      return nav.pinch(
        before.mid,
        (c.x + d.x) / 2 - before.mid.x,
        (c.y + d.y) / 2 - before.mid.y,
        before.gap / gap,
      );
    if (gap > 0 && before.gap > 0) zoomBy(before.gap / gap);
    pan((c.x + d.x) / 2 - before.mid.x, (c.y + d.y) / 2 - before.mid.y);
    cameraMoved();
    return;
  }
  pointers.set(e.pointerId, now);
  if (dragMode === 'none') return;
  const first = dragged < 4;
  const dx = now.x - last.x;
  const dy = now.y - last.y;
  dragged += Math.abs(dx) + Math.abs(dy);
  // Small wobbles of a tap shouldn't move anything
  if (dragged < 4) return;
  if (dragMode === 'planet') {
    nav.drag(first ? origin : last, now);
    return;
  }
  if (dragMode === 'straighten') {
    const x = e.clientX - startX,
      y = e.clientY - startY;
    guide.style.width = Math.hypot(x, y) + 'px';
    guide.style.transform = 'rotate(' + Math.atan2(y, x) + 'rad)';
    if (!guide.isConnected) document.body.append(guide);
    return;
  }
  if (dragMode === 'move') {
    const o = world.objects[world.selected];
    if (!o) return;
    const {position, d} = pointerRay(now.x, now.y);
    const level = meetLevel(position, d, o.center[1]);
    if (!level) return;
    o.center = level.map((x, i) => x + grabOffset[i]);
    objectsEdited();
    return;
  }
  if (dragMode === 'pan') pan(dx, dy);
  else if (dragMode === 'look') look(dx, dy);
  else orbit(dx, dy);
  cameraMoved();
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    // Trackpad pinches come as wheel events with ctrl held
    const pixels =
      e.deltaY *
      (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1);
    const step = pixels * (e.ctrlKey ? 0.01 : 0.001);
    const factor = Math.exp(
      world.scene.atmosphere ? Math.max(-0.25, Math.min(0.25, step)) : step,
    );
    // Toward whatever is under the pointer, slowing as it nears, so any
    // detail can be reached; the sky or nothing zooms toward the target
    if (planet()) return nav.zoom(e.offsetX, e.offsetY, factor);
    const {d, t} = surfaceAt(e.offsetX, e.offsetY);
    if (t) zoomToward(d, t, factor);
    else zoomBy(factor);
    cameraMoved();
  },
  {passive: false},
);

/**
 * What's under a point on the canvas, and how far along the ray through it,
 * or 0 for the sky. Sky domes aren't things you can pick up or fly to.
 */
const surfaceAt = (/** @type {number} */ x, /** @type {number} */ y) => {
  const {position, forward, d} = pointerRay(x, y);
  const {index, t} = hitObject(world.gpuObjects, position, d);
  const hit = world.gpuObjects[index];
  const solid = hit && hit.id !== world.scene.sun && !hit.sky && isFinite(t);
  return {id: solid ? hit.id : -1, t: solid ? t : 0, forward, d};
};

/**
 * Selects the object at a point on the canvas, focuses on it, and orbits
 * at its depth from then on
 */
const click = (/** @type {number} */ x, /** @type {number} */ y) => {
  const {id, t, forward, d} = surfaceAt(x, y);
  // Clicking the selection again lets it go
  select(id === world.selected ? -1 : id);
  if (!t || planet()) return;
  // The lens focuses on a plane, so it's the depth that matters
  camera.focus = t * dot(forward, d);
  pivotAt(camera.focus);
  saveCamera();
  if (settings.dof > 0) restart();
};

const pointerEnd = (/** @type {PointerEvent} */ e) => {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) {
    if (dragMode === 'pinch') {
      nav.finishDrag();
      dragMode = 'none';
    }
    return;
  }
  if (dragMode === 'straighten') {
    guide.remove();
    if (e.type !== 'pointerup') return;
    const x = e.clientX - startX,
      y = e.clientY - startY;
    if (planet() && (Math.hypot(x, y) >= 8 || dragged < 4)) nav.remember();
    if (Math.hypot(x, y) >= 8) {
      const correction = (Math.atan2(-x, -y) * 180) / Math.PI;
      camera.roll =
        Math.round((((camera.roll + correction + 540) % 360) - 180) * 10) / 10;
    } else if (dragged < 4) camera.roll = 0;
    else return;
    cameraMoved();
    return;
  }
  if (dragMode === 'planet') nav.finishDrag();
  // A click or tap: select what's under it, and focus on it
  if (
    e.type === 'pointerup' &&
    dragMode !== 'none' &&
    dragged < 4 &&
    e.button <= 0
  ) {
    if (world.scene.sun !== undefined && e.altKey) {
      aimSun(pointerRay(e.offsetX, e.offsetY).d);
      objectsEdited();
    } else if (dragMode === 'planet') {
      nav.tapAt(e);
    } else click(e.offsetX, e.offsetY);
  }
};
canvas.addEventListener('pointerup', pointerEnd);
canvas.addEventListener('pointercancel', pointerEnd);

document.addEventListener('keydown', (e) => {
  if (
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLSelectElement
  )
    return;
  if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    view.paused = !view.paused;
  } else if (e.key === 'r') {
    nav.home();
  } else if (
    planet() &&
    e.key === 'z' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey
  ) {
    nav.previousView();
  } else if (e.key === 'd') {
    settings.denoise = !settings.denoise;
    displayChanged();
  } else if (e.key === 'Escape') {
    select(-1);
  } else if (e.key === 'Backspace' || e.key === 'Delete') {
    removeSelected();
  } else if (e.key === 'n') {
    view.showTiles = !view.showTiles;
    redraw();
  } else if (e.key === 't') {
    settings.tone = toneCurves[(toneCurves.indexOf(settings.tone) + 1) % 3];
    brightnessChanged();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    nextScene(e.key === 'ArrowLeft' ? -1 : 1);
  }
});
