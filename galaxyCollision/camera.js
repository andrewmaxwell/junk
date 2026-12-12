// An orbit camera around the center of mass (the origin), z up.
// Drag to turn, scroll or pinch to zoom.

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
  const cam = {yaw: 0.5, pitch: 0.6, dist: 45, spin: 0};
  const pointers = new Map();
  let spread = 0;
  const pinch = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pointers.size === 2) spread = pinch();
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
    },
    {passive: false},
  );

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
    const x = normalize(cross([0, 0, 1], z));
    const y = cross(z, x);
    const view = new Float32Array([
      x[0],
      y[0],
      z[0],
      0,
      x[1],
      y[1],
      z[1],
      0,
      x[2],
      y[2],
      z[2],
      0,
      -dot(x, eye),
      -dot(y, eye),
      -dot(z, eye),
      1,
    ]);
    const f = 1 / Math.tan(0.4);
    const near = 0.05;
    const far = 2000;
    const proj = new Float32Array([
      f / aspect,
      0,
      0,
      0,
      0,
      f,
      0,
      0,
      0,
      0,
      far / (near - far),
      -1,
      0,
      0,
      (near * far) / (near - far),
      0,
    ]);
    return multiply(proj, view);
  };

  return cam;
};
