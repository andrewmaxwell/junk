import {HOP, LONG, SHORT, STEP} from './separation.js';

export function layerView(canvas, redraw, fail) {
  const ctx = canvas.getContext('2d');
  let source, worker, result;
  function load(rec) {
    if (source === rec) return;
    source = rec;
    worker?.terminate();
    result = null;
    worker = new Worker(new URL('./separation-worker.js', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = ({data}) => {
      if (source !== rec) return;
      result = data;
      worker.terminate();
      redraw();
    };
    worker.onerror = (e) => {
      if (source !== rec) return;
      worker.terminate();
      source = null;
      fail(e.message);
    };
    worker.postMessage({samples: rec.samples, sampleRate: rec.sampleRate});
  }
  function draw(rec, view, layer) {
    load(rec);
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    if (!result) return false;
    const w = canvas.width,
      h = canvas.height;
    ctx.fillStyle = '#01050c';
    ctx.fillRect(0, 0, w, h);
    if (layer !== 'harmonic')
      drawFields(ctx, result, view, rec.sampleRate, layer);
    if (layer === 'mix' || layer === 'harmonic')
      drawTracks(ctx, result.tracks, view, dpr);
    return true;
  }
  function inspect(t, f, view) {
    if (!result) return [];
    const span = Math.log(view.f1 / view.f0);
    let best = 12,
      hit;
    result.tracks.forEach(({start, points}, i) => {
      const at = t / HOP - start;
      if (at < 0 || at > points.length - 1) return;
      const index = Math.min(points.length - 2, Math.floor(at));
      const a = points[index],
        b = points[index + 1],
        p = points[Math.round(at)];
      const hz = a.hz * (b.hz / a.hz) ** (at - index);
      const distance = (innerHeight * Math.abs(Math.log(hz / f))) / span;
      if (distance < best) {
        best = distance;
        hit = [
          [
            'partial #' + (i + 1),
            hz.toFixed(1) +
              ' Hz · ' +
              Math.round(
                ((points.length - 1) * HOP * 1000) / source.sampleRate,
              ) +
              ' ms',
          ],
        ];
        if (p.order)
          hit.push([
            'harmonic estimate',
            p.order + ' × ' + p.root.toFixed(1) + ' Hz',
          ]);
      }
    });
    return hit ?? [];
  }
  return {draw, inspect, samples: (key) => result?.[key]};
}

// A max over covered frames keeps single attacks visible at overview scale.
// Interpolate frequency on the log axis. Both fields use the same dB range.
function drawFields(ctx, {attacks, residual}, v, rate, layer) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const image = ctx.createImageData(w, h),
    pixels = image.data;
  // Attacks need the short window. Using it for the residual too
  // spread one 100 Hz component across much of the bottom octave.
  function paint(data, n, hop, red, green, blue) {
    const bins = n / 2 + 1,
      stride = (v.t1 - v.t0) / w / hop;
    const first = new Int32Array(w),
      last = new Int32Array(w);
    for (let x = 0; x < w; x++) {
      const t = v.t0 / hop + x * stride;
      first[x] = Math.floor(t) * bins;
      last[x] = Math.max(first[x], (Math.ceil(t + stride) - 1) * bins);
    }
    for (let y = 0; y < h; y++) {
      const bin = (v.f1 * (v.f0 / v.f1) ** ((y + 0.5) / h) * n) / rate;
      const k = Math.floor(bin),
        r = bin - k;
      for (let x = 0; x < w; x++) {
        let value = 0;
        for (let j = first[x] + k; j <= last[x] + k; j += bins) {
          value = Math.max(value, data[j] * (1 - r) + data[j + 1] * r);
        }
        if (stride < 1) {
          const t = v.t0 / hop + (x + 0.5) * stride;
          const base = Math.floor(t) * bins + k;
          const a = data[base] * (1 - r) + data[base + 1] * r;
          const b = data[base + bins] * (1 - r) + data[base + bins + 1] * r;
          value = a + (b - a) * (t - Math.floor(t));
        }
        const i = (y * w + x) * 4;
        const level = (value * value) / 114;
        pixels[i] += red * level;
        pixels[i + 1] += green * level;
        pixels[i + 2] += blue * level;
      }
    }
  }
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 1;
    pixels[i + 1] = 5;
    pixels[i + 2] = 12;
    pixels[i + 3] = 255;
  }
  if (layer !== 'noise') paint(attacks, SHORT, STEP, 1, 0.51, 0.19);
  if (layer !== 'transient') paint(residual, LONG, HOP, 0.53, 0.36, 1);
  ctx.putImageData(image, 0, 0);
}

function drawTracks(ctx, tracks, v, dpr) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const dx = (w * HOP) / (v.t1 - v.t0),
    scale = h / Math.log(v.f1 / v.f0);
  // A single stroke per track avoids bright dots where separately
  // capped segments overlap. The color follows measured peak amplitude.
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  for (const {start, points} of tracks) {
    const left = Math.max(0, Math.floor(v.t0 / HOP) - start);
    const right = Math.min(points.length - 1, Math.ceil(v.t1 / HOP) - start);
    if (right <= left) continue;
    const x0 = (start + left - v.t0 / HOP) * dx;
    const gradient = ctx.createLinearGradient(
      x0,
      0,
      x0 + (right - left) * dx,
      0,
    );
    ctx.beginPath();
    for (let i = left; i <= right; i++) {
      const {db, hz} = points[i];
      const strength = Math.min(1, Math.max(0, 1 + db / 90));
      gradient.addColorStop(
        (i - left) / (right - left),
        'rgba(' +
          Math.round(32 + 215 * strength ** 2) +
          ',255,224,' +
          strength ** 1.08 +
          ')',
      );
      ctx.lineTo(x0 + (i - left) * dx, scale * Math.log(v.f1 / hz));
    }
    ctx.strokeStyle = gradient;
    for (const [width, opacity] of [
      [10, 0.055],
      [4, 0.19],
      [1.75, 1],
    ]) {
      ctx.lineWidth = dpr * width;
      ctx.globalAlpha = opacity;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
