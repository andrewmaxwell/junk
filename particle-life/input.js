/*
The camera (zoom, pan, glide, follow), the pointer tools, and taps.

The world is a square that wraps around, usually bigger than the screen, and
the camera shows part of it. Scroll or pinch to zoom in where the pointer is.
Drag with two fingers, the right button, or shift held to pan, whatever the
tool. Double-click to see the whole world. main.js decides what a tap does.
*/

const toolCodes = {stir: 1, pull: 2, push: 3, paint: 4};
const brushTools = Object.keys(toolCodes);

export const tools = [...brushTools, 'pan'];

const maxZoom = 64;

/**
 * onTap(x, y) gets the world point of a click or tap that didn't drag, unless
 * the tool does something to whatever it touches. onPan is called when the
 * view is dragged.
 */
export const makeInput = (canvas, params, {onTap, onPan}) => {
  const cam = {x: 0, y: 0, zoom: 1};
  let width = 1;
  let height = 1;
  let world = 1;
  // where the camera is gliding to, if anywhere
  let glide = null;
  // what it's staying on, if anything: {x, y, vx, vy, zoom}, velocity per
  // step, and a zoom to ease to, if any
  let following = null;
  const pointer = {down: false, panning: false, x: 0, y: 0, dx: 0, dy: 0};
  // every finger or mouse button that's down, by pointerId
  const touches = new Map();
  let pinch = null;
  // where and when a press that could still be a tap started
  let press = null;

  const ring = document.createElement('div');
  ring.style.cssText =
    'position:fixed; pointer-events:none; border:1px solid rgba(255,255,255,0.4); border-radius:50%; display:none';
  document.body.append(ring);
  const showRing = () => {
    const size = params.brushSize * 2;
    Object.assign(ring.style, {
      display:
        brushTools.includes(params.tool) && !pinch && pointer.hovering
          ? 'block'
          : 'none',
      width: `${size}px`,
      height: `${size}px`,
      left: `${pointer.x - size / 2}px`,
      top: `${pointer.y - size / 2}px`,
    });
  };

  const wrap = (v) => ((v % world) + world) % world;
  // the short way around the world
  const shortest = (d) => d - world * Math.round(d / world);
  const toWorld = (sx, sy) => [
    wrap(cam.x + (sx - width / 2) / cam.zoom),
    wrap(cam.y + (sy - height / 2) / cam.zoom),
  ];
  // zoomed out any further, the screen would show the same place twice
  const minZoom = () => Math.max(width, height) / world;
  const clampZoom = (z) => Math.min(maxZoom, Math.max(minZoom(), z));

  /** Zooms to `zoom`, keeping the world point under (sx, sy) where it is. */
  const zoomAt = (zoom, sx, sy) => {
    zoom = clampZoom(zoom);
    if (!following) {
      const [wx, wy] = toWorld(sx, sy);
      cam.x = wrap(wx - (sx - width / 2) / zoom);
      cam.y = wrap(wy - (sy - height / 2) / zoom);
    }
    cam.zoom = zoom;
  };

  const panBy = (dx, dy) => {
    cam.x = wrap(cam.x - dx / cam.zoom);
    cam.y = wrap(cam.y - dy / cam.zoom);
    following = null;
    glide = null;
    onPan();
  };

  /** Moves the camera smoothly to world point (x, y) at this zoom. */
  const glideTo = (x, y, zoom, seconds = 1.6) => {
    following = null;
    glide = {
      dx: shortest(x - cam.x),
      dy: shortest(y - cam.y),
      x,
      y,
      from: cam.zoom,
      to: clampZoom(zoom),
      seconds,
      t: 0,
    };
  };

  const resetView = (seconds) =>
    glideTo(world / 2, world / 2, minZoom(), seconds);

  /** Puts the camera there at once. */
  const jumpTo = (x, y, zoom) => {
    Object.assign(cam, {x: wrap(x), y: wrap(y), zoom: clampZoom(zoom)});
    glide = null;
    following = null;
  };

  /** Keeps the camera on something: {x, y, vx, vy, zoom}, or null to let go. */
  const follow = (thing) => {
    following = thing;
    if (thing) glide = null;
  };

  const setSize = (w, h) => {
    width = w;
    height = h;
    cam.zoom = clampZoom(cam.zoom);
  };

  const setWorld = (size) => {
    world = size;
    cam.x = wrap(cam.x);
    cam.y = wrap(cam.y);
    cam.zoom = clampZoom(cam.zoom);
  };

  const pinchState = () => {
    const [a, b] = [...touches.values()];
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (touches.size === 2) {
      // a second finger turns whatever the first was doing into a pinch
      pointer.down = false;
      pointer.panning = false;
      press = null;
      pinch = pinchState();
      showRing();
      return;
    }
    if (touches.size > 2) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.hovering = e.pointerType === 'mouse';
    pointer.panning = e.button === 2 || e.shiftKey || params.tool === 'pan';
    pointer.down = !pointer.panning;
    press =
      e.button === 0 && !e.shiftKey && ['stir', 'pan'].includes(params.tool)
        ? {x: e.clientX, y: e.clientY, time: e.timeStamp}
        : null;
    showRing();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, {x: e.clientX, y: e.clientY});
    }
    if (pinch) {
      if (touches.size < 2) return;
      const next = pinchState();
      panBy(next.x - pinch.x, next.y - pinch.y);
      if (pinch.dist > 0) {
        zoomAt((cam.zoom * next.dist) / pinch.dist, next.x, next.y);
      }
      pinch = next;
      return;
    }
    // a press that hasn't gone anywhere yet doesn't stir or pan, so that a
    // tap doesn't disturb what it touches
    if (press) {
      const far = e.pointerType === 'mouse' ? 4 : 10;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < far) return;
      press = null;
    }
    const dx = e.clientX - pointer.x;
    const dy = e.clientY - pointer.y;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.hovering = e.pointerType === 'mouse';
    if (pointer.panning) panBy(dx, dy);
    else if (pointer.down) {
      glide = null;
      pointer.dx += dx / cam.zoom;
      pointer.dy += dy / cam.zoom;
    }
    showRing();
  });

  const release = (e) => {
    const wasPress = press;
    press = null;
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    pointer.down = false;
    pointer.panning = false;
    if (e.pointerType !== 'mouse') pointer.hovering = false;
    showRing();
    if (
      wasPress &&
      e.type === 'pointerup' &&
      e.timeStamp - wasPress.time < 400
    ) {
      onTap(...toWorld(wasPress.x, wasPress.y));
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => {
    pointer.hovering = false;
    showRing();
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', () => {
    onPan();
    resetView();
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      glide = null;
      if (following) following.zoom = null;
      // pinches come as small deltas with ctrlKey
      const speed = e.ctrlKey ? 0.01 : 0.002;
      zoomAt(cam.zoom * Math.exp(-e.deltaY * speed), e.clientX, e.clientY);
    },
    {passive: false},
  );

  /**
   * Moves the camera along by this many seconds, in which `elapsed` steps went
   * by, `steps` of them whole ones that start now. Returns what the sim needs
   * for this frame, and clears the pointer's motion.
   */
  const frame = (seconds, elapsed, steps) => {
    if (glide) {
      glide.t = Math.min(1, glide.t + seconds / glide.seconds);
      const {t, from, to} = glide;
      const ease = t * t * t * (t * (6 * t - 15) + 10);
      cam.zoom = from * (to / from) ** ease;
      // zooming, the place it's going to moves steadily across the screen
      // only if the distance left shrinks along with 1 / zoom
      const left =
        Math.abs(Math.log(to / from)) < 0.05
          ? 1 - ease
          : (1 / cam.zoom - 1 / to) / (1 / from - 1 / to);
      cam.x = wrap(glide.x - glide.dx * left);
      cam.y = wrap(glide.y - glide.dy * left);
      if (t === 1) glide = null;
    }
    if (following) {
      const f = following;
      f.x += f.vx * elapsed;
      f.y += f.vy * elapsed;
      const t = 1 - Math.exp(-5 * seconds);
      if (f.zoom) cam.zoom *= (clampZoom(f.zoom) / cam.zoom) ** (t / 2);
      cam.x = wrap(cam.x + f.vx * elapsed + shortest(f.x - cam.x) * t);
      cam.y = wrap(cam.y + f.vy * elapsed + shortest(f.y - cam.y) * t);
    }
    const active = pointer.down && !press && toolCodes[params.tool];
    const perStep = 1 / Math.max(1, steps);
    const result = {
      tool: active || 0,
      pointer: toWorld(pointer.x, pointer.y),
      pointerVel: [pointer.dx * perStep, pointer.dy * perStep],
      brushRadius: params.brushSize / cam.zoom,
      strength: params.strength,
      paintColor: params.paintColor,
    };
    // a frame with no steps in it leaves the motion for the next one
    if (steps >= 1) {
      pointer.dx = 0;
      pointer.dy = 0;
    }
    return result;
  };

  return {
    cam,
    setSize,
    setWorld,
    resetView,
    glideTo,
    jumpTo,
    follow,
    frame,
    showRing,
    minZoom,
    shortest,
    /** The world point under the mouse, or null. */
    get hover() {
      return pointer.hovering && !pointer.panning
        ? {at: toWorld(pointer.x, pointer.y), x: pointer.x, y: pointer.y}
        : null;
    },
    get busy() {
      return touches.size > 0;
    },
  };
};
