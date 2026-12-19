// Preserve an SDR canvas for export and for devices without extended range.
async function extendedSurface(canvas, lost) {
  if (
    !navigator.gpu ||
    !globalThis.Float16Array ||
    !matchMedia('(dynamic-range: high)').matches
  )
    return;
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return;
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  context.configure({
    device,
    format: 'rgba16float',
    alphaMode: 'opaque',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    toneMapping: {mode: 'extended'},
  });
  if (context.getConfiguration?.().toneMapping?.mode !== 'extended') {
    device.destroy();
    return;
  }
  device.lost.then(lost);
  device.addEventListener('uncapturederror', lost);
  return (data, w, h) => {
    canvas.width = w;
    canvas.height = h;
    device.queue.writeTexture(
      {texture: context.getCurrentTexture()},
      data,
      {bytesPerRow: w * 8},
      [w, h],
    );
  };
}

export function cinemaView(redraw) {
  const canvas = document.getElementById('cinema'),
    hdr = document.getElementById('cinema-hdr');
  const key = document.getElementById('cinema-key'),
    status = key.querySelector('span');
  const ctx = canvas.getContext('2d', {alpha: false});
  const cache = document.createElement('canvas');
  let source,
    worker,
    analyzed,
    failed,
    wanted,
    pending,
    finished,
    present,
    initialized = false;
  function fallback() {
    present = null;
    hdr.hidden = true;
    redraw();
  }
  function hide() {
    canvas.hidden = key.hidden = hdr.hidden = true;
  }
  // The transfer is single-use. Keep its identity separate from the data
  // so a repaint cannot re-send a detached buffer or erase a refinement.
  let detailId, mask;
  function hasDetail() {
    return !!wanted && detailId === wanted.base;
  }
  function refine(detail, mix) {
    if (
      !wanted ||
      detail.w !== wanted.w ||
      detail.h !== wanted.h ||
      hasDetail()
    )
      return;
    detailId = wanted.base;
    mask = {data: detail.data, mix};
    wanted = {...wanted, id: detailId + '+'};
    pump();
    redraw();
  }
  function pump() {
    if (!analyzed || pending || failed || finished?.id === wanted.id) return;
    pending = wanted;
    if (mask) {
      worker.postMessage({...pending, detail: mask}, [mask.data.buffer]);
      mask = null;
    } else worker.postMessage(pending);
  }
  function load(rec) {
    if (!initialized) {
      initialized = true;
      extendedSurface(hdr, fallback)
        .then((fn) => {
          if (fn) {
            present = fn;
            redraw();
          }
        })
        .catch(fallback);
    }
    worker?.terminate();
    source = rec;
    analyzed = failed = false;
    detailId = mask = null;
    pending = finished = null;
    hdr.hidden = true;
    worker = new Worker(new URL('./cinema-worker.js', import.meta.url), {
      type: 'module',
    });
    worker.onerror = (e) => {
      if (source !== rec) return;
      failed = true;
      worker.terminate();
      console.error(e.message);
      redraw();
    };
    worker.onmessage = ({data}) => {
      if (source !== rec) return;
      if (data.analyzed) {
        analyzed = true;
        pump();
        return;
      }
      const {w, h} = pending;
      if (pending.id === wanted.id) {
        finished = pending;
        cache.width = w;
        cache.height = h;
        cache
          .getContext('2d')
          .putImageData(new ImageData(data.pixels, w, h), 0, 0);
        if (data.highlights && present) {
          try {
            present(data.highlights, w, h);
          } catch {
            fallback();
          }
        }
        redraw();
      }
      pending = null;
      pump();
    };
    worker.postMessage({
      recording: {samples: rec.samples, sampleRate: rec.sampleRate},
    });
  }
  function draw(rec, view) {
    if (source !== rec) load(rec);
    const dpr = Math.min(devicePixelRatio, 2);
    const w = Math.max(1, Math.round(innerWidth * dpr)),
      h = Math.max(1, Math.round(innerHeight * dpr));
    wanted = {view: {...view}, w, h, dpr, hdr: !!present};
    wanted.base = JSON.stringify(wanted);
    if (!hasDetail()) detailId = mask = null;
    wanted.id = wanted.base + (hasDetail() ? '+' : '');
    pump();
    const ready = finished?.id === wanted.id;
    canvas.hidden = key.hidden = false;
    hdr.hidden = !ready || !present;
    status.textContent = failed
      ? 'Analysis failed · '
      : ready
        ? present
          ? hasDetail()
            ? 'HDR · Fine · '
            : 'HDR · '
          : hasDetail()
            ? 'Fine · '
            : ''
        : analyzed
          ? 'Rendering… · '
          : 'Analyzing… · ';
    canvas.width = w;
    canvas.height = h;
    // Reproject the last complete frame during a gesture. Only a fresh
    // render of the requested bounds can be saved.
    if (finished) {
      const old = finished.view;
      const sx = w / (view.t1 - view.t0),
        sy = h / Math.log(view.f1 / view.f0);
      ctx.drawImage(
        cache,
        (old.t0 - view.t0) * sx,
        Math.log(view.f1 / old.f1) * sy,
        (old.t1 - old.t0) * sx,
        Math.log(old.f1 / old.f0) * sy,
      );
    }
    return ready;
  }
  async function idle() {
    while (!canvas.hidden && !failed && finished?.id !== wanted?.id)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  return {draw, canvas, hide, idle, refine, hasDetail};
}
