// Shows a WebGL canvas in high dynamic range, where 1 is ordinary white and
// more is brighter. WebGL's own canvas can hold such values but Chrome only
// puts them on the screen from a WebGPU one, so each frame is copied to a
// second canvas laid over the first, which still gets the pointer.

const screenHdr = matchMedia('(dynamic-range: high)');

// Calls onChange(on) whenever HDR starts or stops: as the window moves to
// another screen, or if the GPU gives out. Does nothing where the browser
// can't. The WebGL canvas should only be given values over 1 while it's on.
export function createHdr(gl, onChange) {
  const source = gl.canvas;
  const canvas = document.createElement('canvas');
  canvas.className = 'hdr';
  let device = null;
  let context = null;
  const hdr = {on: false, resize, show};

  // The WebGL canvas's pixels as floats while HDR is on, or as usual.
  function store() {
    gl.drawingBufferStorage(
      hdr.on ? gl.RGBA16F : gl.RGBA8,
      source.width,
      source.height,
    );
  }

  function turn(on) {
    if (on === hdr.on) return;
    hdr.on = on;
    store();
    if (on) source.after(canvas);
    else canvas.remove();
    onChange(on);
  }

  async function start() {
    if (!gl.drawingBufferStorage || !gl.getExtension('EXT_color_buffer_float'))
      return false;
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return false;
    const {maxTextureDimension2D} = adapter.limits;
    device = await adapter.requestDevice({
      requiredLimits: {maxTextureDimension2D},
    });
    const stop = (message) => {
      console.error('HDR stopped:', message);
      device = null;
      turn(false);
    };
    device.lost.then((info) => stop(info.message));
    device.addEventListener('uncapturederror', (e) => stop(e.error.message));
    context = canvas.getContext('webgpu');
    context.configure({
      device,
      format: 'rgba16float',
      toneMapping: {mode: 'extended'},
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    // Browsers that don't know toneMapping ignore it, and would clip.
    return context.getConfiguration?.()?.toneMapping?.mode === 'extended';
  }

  let started = null;
  async function check() {
    if (screenHdr.matches) started ??= start();
    const ready = await started;
    turn(!!ready && !!device && screenHdr.matches);
  }
  const update = () => check().catch((e) => console.warn('No HDR:', e));
  screenHdr.addEventListener('change', update);
  update();

  // After the WebGL canvas changes size.
  function resize() {
    if (hdr.on) store();
  }

  // Puts what the WebGL canvas now holds on the screen.
  function show() {
    if (!hdr.on) return;
    const {width, height} = source;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    device.queue.copyExternalImageToTexture(
      {source},
      {texture: context.getCurrentTexture()},
      [width, height],
    );
  }
  return hdr;
}
