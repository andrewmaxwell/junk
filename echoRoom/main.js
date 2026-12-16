import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';

// Echo tracks: one column per tick, path length going up, brightness = echo strength.
// Walls show up as curves that move smoothly as the mic wanders.

const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const info = document.querySelector('#info');
const M = {left: 56, right: 12, top: 40, bottom: 28, gap: 30};

const params = {
  run: '',
  view: 'path length',
  removeStatic: false,
  floor: -45,
  maxM: 8,
  truth: true,
  fit: true,
};
let data = null;
let solved = null; // runs/NAME.solve.json, if solve.py has run
const WALL_COLORS = ['#4cf', '#4f8', '#f4f', '#ff4', '#f84', '#aaf'];
let hover = null;

const names = await (await fetch('runs/index.json')).json();
params.run = names.at(-1); // the most recently analyzed
const gui = new GUI();
gui.add(params, 'run', names).onChange(load);
gui
  .add(params, 'view', ['path length', 'extra path after direct'])
  .onChange(draw);
gui.add(params, 'removeStatic').name('remove static').onChange(draw);
gui.add(params, 'floor', -60, -10, 1).name('floor (dB)').onChange(draw);
gui.add(params, 'maxM', 0.5, 12, 0.5).name('max path (m)').onChange(draw);
gui.add(params, 'truth').name('true direct (sim)').onChange(draw);
gui.add(params, 'fit').name('predicted echoes').onChange(draw);

async function load() {
  data = await (await fetch(`runs/${params.run}.tracks.json`)).json();
  for (const sp of data.speakers) {
    const bin = atob(sp.image);
    sp.pixels = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  }
  const res = await fetch(`runs/${params.run}.solve.json`);
  solved = res.ok ? await res.json() : null;
  const c = data.clock;
  M.top = c.speakers_cm ? 58 : 40; // room for the second info line
  info.textContent =
    `${data.name}   latency ${c.latency_ms} ms   drift ${c.drift_ppm} ppm   ` +
    `fit residual ${c.resid_us} µs   still ticks ${c.still_start} + ${c.still_end}   ` +
    `held on ${c.held_on}   speaker spacing ${c.spacing_cm} cm   ` +
    `end vs start ${c.end_vs_start_cm} cm   noisy ticks ${c.noisy_ticks} (red)` +
    (c.speakers_cm
      ? `\nMac delay ${c.mac_delay_ms} ms   ${c.speakers_cm} cm`
      : '');
  draw();
}

// meters per row, and the path length of row 0
const metersPerRow = () => data.c / data.sr;
const relative = () => params.view !== 'path length';

// dB of speaker sp, column col, at path length m (absolute or past the direct sound)
function sample(sp, col, m) {
  const row = relative()
    ? sp.directRow[col] + m / metersPerRow()
    : data.pre + (m - data.hold) / metersPerRow();
  const r = Math.round(row);
  if (r < 0 || r >= data.rows) return -60;
  return (sp.pixels[col * data.rows + r] / 255) * 60 - 60;
}

// dark blue through orange to near white
const STOPS = [
  [0, [8, 8, 20]],
  [0.35, [60, 30, 110]],
  [0.65, [210, 70, 60]],
  [0.85, [250, 170, 50]],
  [1, [255, 250, 220]],
];
function color(t) {
  t = Math.min(1, Math.max(0, t));
  let i = 1;
  while (STOPS[i][0] < t) i++;
  const [t0, a] = STOPS[i - 1];
  const [t1, b] = STOPS[i];
  const f = (t - t0) / (t1 - t0);
  return a.map((v, k) => v + (b[k] - v) * f);
}

function panelRect(i) {
  const n = data.speakers.length;
  const h = (innerHeight - M.top - M.bottom - M.gap * (n - 1)) / n;
  return {
    x: M.left,
    y: M.top + i * (h + M.gap),
    w: innerWidth - M.left - M.right,
    h,
  };
}

function drawPanel(sp, i) {
  const {x, y, w, h} = panelRect(i);
  const cols = sp.times.length;
  const rows = Math.max(1, Math.round(h));
  const img = new ImageData(cols, rows);
  const db = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const m = ((rows - 1 - r) / (rows - 1)) * params.maxM;
    for (let c = 0; c < cols; c++) db[r * cols + c] = sample(sp, c, m);
  }
  if (params.removeStatic) {
    // subtract each row's median over time, leaving only what moves
    const tmp = new Float32Array(cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) tmp[c] = db[r * cols + c];
      tmp.sort();
      const med = tmp[cols >> 1];
      for (let c = 0; c < cols; c++) db[r * cols + c] -= med;
    }
  }
  for (let k = 0; k < cols * rows; k++) {
    const t = params.removeStatic
      ? db[k] / -params.floor / 0.5
      : (db[k] - params.floor) / -params.floor;
    const [R, G, B] = color(t);
    img.data.set([R, G, B, 255], k * 4);
  }
  const off = new OffscreenCanvas(cols, rows);
  off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, x, y, w, h);

  const t0 = sp.times[0];
  const t1 = sp.times.at(-1);
  const X = (t) => x + ((t - t0) / (t1 - t0 || 1)) * w;
  const Y = (m) => y + h - (m / params.maxM) * h;

  // still-on-the-speaker phases
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (const p of data.phases)
    if (p.name !== 'scan')
      ctx.fillRect(
        X(Math.max(p.start, t0)),
        y,
        X(Math.min(p.end, t1)) - X(Math.max(p.start, t0)),
        h,
      );

  // ticks spoiled by noise just before them
  ctx.fillStyle = '#f33';
  sp.noisy.forEach(
    (n, k) => n && ctx.fillRect(X(sp.times[k]) - 1, y - 5, 2, 4),
  );

  if (params.truth && sp.truthDirect && !relative()) {
    ctx.strokeStyle = 'rgba(0,255,200,0.7)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    sp.truthDirect.forEach((m, k) => ctx.lineTo(X(sp.times[k]), Y(m)));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // echoes the solved room predicts, one color per wall
  if (params.fit && solved) {
    const pred = solved.predicted[i];
    for (const [col, paths] of Object.entries(pred)) {
      paths.forEach((m, w) => {
        if (m === null) return;
        const v = relative() ? m - sp.direct[col] : m;
        if (v < 0 || v > params.maxM) return;
        ctx.fillStyle = WALL_COLORS[w];
        ctx.fillRect(X(sp.times[col]) - 1, Y(v) - 1, 2, 2);
      });
    }
  }

  // axes
  ctx.fillStyle = '#ccc';
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const step = params.maxM > 4 ? 1 : params.maxM > 1.5 ? 0.5 : 0.1;
  for (let m = 0; m <= params.maxM + 1e-9; m += step) {
    ctx.fillText(m.toFixed(step < 1 ? 1 : 0), x - 6, Y(m));
    ctx.beginPath();
    ctx.moveTo(x, Y(m));
    ctx.lineTo(x + 6, Y(m));
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let t = Math.ceil(t0 / 10) * 10; t <= t1; t += 10)
    ctx.fillText(`${t}s`, X(t), y + h + 4);
  ctx.save();
  ctx.translate(14, y + h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `${(data.names || ['left', 'right'])[i]} speaker: ${relative() ? 'extra path (m)' : 'path (m)'}`,
    0,
    0,
  );
  ctx.restore();

  if (hover && hover.panel === i) {
    const c = Math.round(((hover.x - x) / w) * (cols - 1));
    const m = ((y + h - hover.y) / h) * params.maxM;
    if (c >= 0 && c < cols && m >= 0) {
      const label = `${sp.times[c].toFixed(1)} s   ${m.toFixed(2)} m   ${sample(sp, c, m).toFixed(0)} dB   direct ${sp.direct[c].toFixed(2)} m`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#fff';
      ctx.fillText(
        label,
        Math.min(hover.x + 10, innerWidth - 300),
        hover.y - 6,
      );
    }
  }
}

function draw() {
  if (!data) return;
  const dpr = devicePixelRatio;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  canvas.style.width = `${innerWidth}px`;
  canvas.style.height = `${innerHeight}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, innerWidth, innerHeight);
  ctx.font = '12px system-ui, sans-serif';
  data.speakers.forEach(drawPanel);
  if (params.fit && solved) {
    // legend
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    solved.walls.forEach(({name, d}, w) => {
      ctx.fillStyle = WALL_COLORS[w];
      ctx.fillText(`${name} ${d.toFixed(2)} m`, M.left + w * 130, M.top - 18);
    });
  }
}

canvas.addEventListener('mousemove', (e) => {
  if (!data) return;
  const panel = data.speakers
    .map((_, i) => i)
    .find((i) => {
      const r = panelRect(i);
      return (
        e.clientX >= r.x &&
        e.clientX <= r.x + r.w &&
        e.clientY >= r.y &&
        e.clientY <= r.y + r.h
      );
    });
  hover = panel === undefined ? null : {panel, x: e.clientX, y: e.clientY};
  draw();
});
addEventListener('resize', draw);
load();
