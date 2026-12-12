/*
An orbit camera around the center of mass (the origin), z up. Drag to turn,
scroll or pinch to zoom, double-click or double-tap to frame it again.

Until you zoom, it frames the galaxies by itself: `frame(radius)` sets how far
out the stars reach, and the camera glides to fit that in the shorter side of
the screen.
*/

// half the view angle across the screen's shorter side
const HALF_FOV = 0.4;
// seconds over which the measured reach of the stars is averaged
const SMOOTHING = 3;
// how quickly the auto zoom follows it, per second: it takes about 3 s to
// close most of a change
const STIFFNESS = 0.8;

const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// column-major, for WGSL
const multiply = (a, b) => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};

export const makeCamera = (canvas) => {
  const cam = {yaw: 0.5, pitch: 0.6, dist: 45, spin: 0.02, auto: true};
  const pointers = new Map();
  let spread = 0;
  // auto zoom works in log distance, so zooming in and out feel alike. The
  // measured reach is noisy and arrives in steps every half second, so it's
  // smoothed over a few seconds (goal), and the camera follows that with a
  // critically damped spring: its zoom speed changes gradually, never jumps,
  // and it settles without overshooting.
  let measured = Math.log(cam.dist);
  let goal = measured;
  let zoomSpeed = 0;
  let lastDown = 0;
  const pinch = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  // anything the person does is a sign they're looking at something
  const touched = () => cam.onTouch?.();

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pointers.size === 2) spread = pinch();
    // a double click or tap frames it again (dblclick doesn't fire on phones)
    if (pointers.size === 1 && e.timeStamp - lastDown < 300) cam.auto = true;
    lastDown = e.timeStamp;
    touched();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pointers.size === 1) {
      cam.yaw -= (e.clientX - p.x) * 0.006;
      cam.pitch += (e.clientY - p.y) * 0.006;
      cam.pitch = Math.max(-1.55, Math.min(1.55, cam.pitch));
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size === 2) {
      const s = pinch();
      cam.dist *= spread / s;
      cam.auto = false;
      spread = s;
    }
  });
  const up = (e) => pointers.delete(e.pointerId);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      cam.dist *= Math.exp(e.deltaY * 0.001);
      cam.auto = false;
      touched();
    },
    {passive: false},
  );

  cam.frame = (radius) => {
    // a fifth to spare, since the smoothed camera lags things spreading out
    measured = Math.log((1.2 * radius) / Math.sin(HALF_FOV));
  };

  cam.update = (seconds) => {
    if (!pointers.size) cam.yaw += cam.spin * seconds;
    goal += (measured - goal) * (1 - Math.exp(-seconds / SMOOTHING));
    if (cam.auto) {
      // x'' = w²(goal - x) - 2w x', stepped implicitly so it's smooth and
      // stable at any frame rate
      const x = Math.log(cam.dist);
      const w = STIFFNESS;
      const dt = seconds;
      zoomSpeed =
        (zoomSpeed + w * w * (goal - x) * dt) /
        (1 + 2 * w * dt + w * w * dt * dt);
      cam.dist = Math.exp(x + zoomSpeed * seconds);
    } else {
      zoomSpeed = 0;
    }
    cam.dist = Math.max(2, Math.min(400, cam.dist));
  };

  cam.viewProj = (aspect) => {
    const {yaw, pitch, dist} = cam;
    const eye = [
      dist * Math.cos(pitch) * Math.cos(yaw),
      dist * Math.cos(pitch) * Math.sin(yaw),
      dist * Math.sin(pitch),
    ];
    const z = normalize(eye);
    const x = normalize(cross([0, 0, 1], z));
    const y = cross(z, x);
    // prettier-ignore
    const view = new Float32Array([
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
    ]);
    // the shorter side always spans HALF_FOV each way, so a tall phone
    // screen doesn't crop the sides
    const fy = Math.min(1, aspect) / Math.tan(HALF_FOV);
    const near = 0.05;
    const far = 2000;
    // prettier-ignore
    const proj = new Float32Array([
      fy / aspect, 0, 0, 0,
      0, fy, 0, 0,
      0, 0, far / (near - far), -1,
      0, 0, (near * far) / (near - far), 0,
    ]);
    return multiply(proj, view);
  };

  return cam;
};
