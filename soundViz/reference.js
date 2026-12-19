import {BINS, SIZE} from './spectrum.js';

export const colors = [
  '#000207',
  '#101435',
  '#343780',
  '#207eb2',
  '#28d7cc',
  '#c7f894',
  '#fff2bd',
];
const lut = colors.map((c) =>
  [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)),
);
const palette = Array.from({length: 256}, (_, i) => {
  const pos = (i / 255) * (lut.length - 1),
    a = Math.min(lut.length - 2, Math.floor(pos));
  return lut[a].map((v, k) => v + (pos - a) * (lut[a + 1][k] - v));
});
const unit = (x) => Math.max(0, Math.min(1, x));

// Pool by maximum where several bins or frames fit in one pixel. Otherwise
// interpolate in dB for display only. The inspector uses the original samples.
export function raster({levels, frames, hop}, rate, v, w, h) {
  const data = new Uint8Array(w * h);
  const freq = (y) => (v.f0 * (v.f1 / v.f0) ** (y / h) * SIZE) / rate;
  const time = (x) => v.t0 / hop + ((x / w) * (v.t1 - v.t0)) / hop;
  const interpolate = time(1) - time(0) < 1;
  for (let y = 0; y < h; y++) {
    const f = freq(y + 0.5),
      k = Math.min(BINS - 2, Math.floor(f));
    const lo = Math.ceil(freq(y)),
      hi = Math.min(BINS - 1, Math.floor(freq(y + 1)));
    for (let x = 0; x < w; x++) {
      const t = time(x + 0.5),
        i = Math.min(frames - 2, Math.floor(t));
      let db = -180;
      for (
        let j = interpolate ? i : Math.ceil(time(x)),
          end = interpolate
            ? i + 1
            : Math.min(frames - 1, Math.ceil(time(x + 1)) - 1);
        j <= end;
        j++
      ) {
        const base = j * BINS;
        let peak =
          levels[base + k] +
          (f - k) * (levels[base + k + 1] - levels[base + k]);
        for (let b = lo; b <= hi; b++) peak = Math.max(peak, levels[base + b]);
        if (interpolate) {
          if (j === i) db = peak;
          else db += (t - i) * (peak - db);
        } else db = Math.max(db, peak);
      }
      data[y * w + x] = Math.round(255 * unit((db + 80) / 80));
    }
  }
  return data;
}

function heat(ctx, {data, w, h}) {
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const rgb = palette[data[y * w + x]],
        i = ((h - 1 - y) * w + x) * 4;
      image.data[i] = rgb[0];
      image.data[i + 1] = rgb[1];
      image.data[i + 2] = rgb[2];
      image.data[i + 3] = 255;
    }
  ctx.putImageData(image, 0, 0);
}

// Oblique projection. Each frequency strip is a time trace; draw far to
// near so a foreground peak hides the base of the strip behind it.
function relief(ctx, {data, w, h}, v, rate, skew, height) {
  const W = innerWidth,
    H = innerHeight;
  const dx = skew * W,
    dy = H * height;
  const left = 70 - Math.min(0, dx),
    bottom = H - 48;
  const width = W - 106 - Math.abs(dx),
    depth = bottom - 78 - dy;
  ctx.fillStyle = '#02050b';
  ctx.fillRect(0, 0, W, H);
  ctx.font = '12px system-ui';
  ctx.textAlign = 'right';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 6; i++) {
    const r = i / 6,
      x = left + dx * r,
      y = bottom - depth * r;
    ctx.fillStyle = '#9ab1c5';
    const hz = v.f0 * (v.f1 / v.f0) ** r;
    ctx.fillText(hz.toFixed(v.f1 - v.f0 < 10 ? 2 : 0) + ' Hz', 66, y + 4);
    ctx.fillStyle = '#152331';
    ctx.fillRect(70, y, x + width - 70, 1);
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9ab1c5';
  for (let i = 0; i <= 4; i++)
    ctx.fillText(
      ((v.t0 + ((v.t1 - v.t0) * i) / 4) / rate).toFixed(
        v.t1 - v.t0 < rate * 0.01 ? 5 : 3,
      ) + ' s',
      left + (width * i) / 4,
      bottom + 22,
    );
  ctx.lineJoin = 'round';
  for (let y = h - 1; y >= 0; y--) {
    const r = (y + 0.5) / h,
      x0 = left + dx * r,
      y0 = bottom - depth * r;
    const grad = ctx.createLinearGradient(0, y0, 0, y0 - dy);
    colors.forEach((c, i) => grad.addColorStop(i / (colors.length - 1), c));
    const ctxPath = new Path2D();
    let max = 0;
    for (let x = 0; x < w; x++) {
      const val = data[y * w + x];
      max = Math.max(max, val);
      ctxPath.lineTo(x0 + (width * (x + 0.5)) / w, y0 - (dy * val) / 255);
    }
    if (!max) continue;
    const area = new Path2D(ctxPath);
    area.lineTo(x0 + width, y0);
    area.lineTo(x0, y0);
    ctx.fillStyle = 'rgba(3,10,22,.68)';
    ctx.fill(area);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.2;
    ctx.stroke(ctxPath);
  }
}

export function reference(canvas, redraw, onError) {
  const ctx = canvas.getContext('2d');
  let source, worker, grid, cache, key, drag;
  let skew = 0.14,
    height = 0.21;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = {x: e.clientX, y: e.clientY, skew, height};
  };
  canvas.onlostpointercapture = () => (drag = null);
  canvas.onpointermove = (e) => {
    if (!drag) return;
    skew = Math.max(
      -0.36,
      Math.min(0.36, drag.skew + (e.clientX - drag.x) / innerWidth),
    );
    height = Math.max(
      0.06,
      Math.min(0.55, drag.height + (drag.y - e.clientY) / innerHeight),
    );
    redraw();
  };
  canvas.ondblclick = () => {
    skew = 0.14;
    height = 0.21;
    redraw();
  };
  return (rec, v, three) => {
    if (source !== rec) {
      worker?.terminate();
      source = rec;
      grid = cache = null;
      worker = new Worker(new URL('./spectrum-worker.js', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (e) => {
        if (rec !== source) return;
        grid = e.data;
        worker.terminate();
        redraw();
      };
      worker.onerror = (e) => onError(e.message);
      worker.postMessage(rec);
    }
    const dpr = Math.min(2, devicePixelRatio);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    if (!grid) return false;
    const w = three ? Math.min(canvas.width, 1400) : canvas.width;
    const h = three
      ? Math.min(300, Math.round(innerHeight * 0.36))
      : canvas.height;
    const next = JSON.stringify([w, h, v]);
    if (!cache || key !== next) {
      cache = {w, h, data: raster(grid, rec.sampleRate, v, w, h)};
      key = next;
    }
    if (three) {
      ctx.scale(dpr, dpr);
      relief(ctx, cache, v, rec.sampleRate, skew, height);
    } else heat(ctx, cache);
    return true;
  };
}
