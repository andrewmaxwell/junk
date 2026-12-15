/*
An orbit camera around the center of mass (the origin), z up. Drag to turn,
scroll or pinch to zoom. It never moves by itself, apart from the optional
spin, so anything that grows or shrinks on screen really is.
*/

// half the view angle across the screen's shorter side
const HALF_FOV = 0.4;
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
  const cam = {yaw: 0.5, pitch: 0.6, dist: 45, spin: 0.1};
  const pointers = new Map();
  let spread = 0;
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
    touched();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pointers.size === 1) {
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      // on a tall screen the picture is turned a quarter (see viewProj), so
      // the drag directions turn with it
      const tall = canvas.clientHeight > canvas.clientWidth;
      cam.yaw -= (tall ? dy : dx) * 0.006;
      cam.pitch += (tall ? -dx : dy) * 0.006;
      cam.pitch = Math.max(-1.55, Math.min(1.55, cam.pitch));
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size === 2) {
      const s = pinch();
      cam.dist *= spread / s;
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
      touched();
    },
    {passive: false},
  );

  // stand back far enough that a sphere of this radius around the center
  // fits in the shorter side of the screen
  cam.fit = (radius) => {
    cam.dist = radius / Math.sin(HALF_FOV);
  };

  cam.update = (seconds) => {
    if (!pointers.size) cam.yaw += cam.spin * seconds;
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
    let x = normalize(cross([0, 0, 1], z));
    let y = cross(z, x);
    // views are set up for a wide screen, with the action spread side to
    // side; on a tall one the picture is turned a quarter so it runs along
    // the long side instead
    if (aspect < 1) [x, y] = [y, x.map((v) => -v)];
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
