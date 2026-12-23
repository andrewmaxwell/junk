// The WebGPU side: the shaders' pipelines and buffers, and drawing frames.
// Samples add up across frames until something restarts them.

import {whiteBalance} from './photography.js';
import {albedoTable} from './ggx.js';
import {settings, toneCurves, view} from './settings.js';
import {
  DIAMOND,
  GLASS,
  LIGHT,
  MANDELBULB,
  PLATE,
  TEAPOT,
  isBounded,
  packHierarchy,
  packObjects,
  relativeToEye,
} from './shapes.js';
import {denoiseShader} from './shaders/denoise.js';
import {displayShader} from './shaders/display.js';
import {glowShader} from './shaders/glow.js';
import {tileShader} from './shaders/tiles.js';
import {traceShader} from './shaders/trace.js';
import {
  PHOTONS,
  PHOTON_CELLS,
  PHOTON_MAP_SIZE,
  photonShader,
} from './shaders/photons.js';
import {isSmooth, photonEmitters} from './photons.js';
import {packDiamond} from './diamond.js';
import {packTeapot} from './teapot.js';

const canvas = /** @type {HTMLCanvasElement} */ (
  document.querySelector('canvas')
);
const stats = /** @type {HTMLElement} */ (document.querySelector('#stats'));

/**
 * How far around a point the first frame gathers photons from, in units of
 * the bumps' size (a 300th of the scene)
 */
const PHOTON_RADIUS = 1;

const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
if (!adapter) {
  // Show what it would have shown
  document.body.style.background = '#111 url(image.png) center / cover';
  canvas.style.visibility = 'hidden';
  stats.style.fontSize = '15px';
  stats.textContent =
    "This path tracer runs on the GPU through WebGPU, which this browser doesn't offer. " +
    'Try a recent Chrome, Edge or Safari. Above, a picture of what it draws.';
  throw new Error('No WebGPU');
}
/**
 * With ?timing in the URL, the GPU times each pass, and the stats show
 * them, for finding what's slow
 */
const timing =
  new URLSearchParams(location.search).has('timing') &&
  adapter.features.has('timestamp-query');
const device = await adapter.requestDevice({
  requiredFeatures: timing ? ['timestamp-query'] : [],
  // The sums buffer is 16 bytes per pixel, which can pass the default limit
  // on big screens
  requiredLimits: {
    maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    maxBufferSize: adapter.limits.maxBufferSize,
  },
});
/** Set once something has gone wrong for good */
export let failure = '';
/** Shows a problem where people will see it, rather than a frozen image */
const fail = (/** @type {string} */ message) => {
  failure = message;
  stats.textContent = message;
};
device.addEventListener('uncapturederror', (e) =>
  fail(
    `GPU error: ${/** @type {GPUUncapturedErrorEvent} */ (e).error.message}`,
  ),
);
device.lost.then((info) =>
  fail(
    `The GPU stopped (${info.message || info.reason}). Reload to try again.`,
  ),
);

const context = /** @type {GPUCanvasContext} */ (canvas.getContext('webgpu'));
const dynamicRange = matchMedia('(dynamic-range: high)');
function configure() {
  view.hdr = dynamicRange.matches;
  try {
    context.configure({
      device,
      // Float, so values over 1 survive to the screen
      format: 'rgba16float',
      alphaMode: 'opaque',
      // 'extended' shows values over 1 as brighter than white
      toneMapping: {mode: view.hdr ? 'extended' : 'standard'},
    });
    const config = /** @type {any} */ (context).getConfiguration?.();
    if (config?.toneMapping?.mode !== 'extended') view.hdr = false;
  } catch (error) {
    if (!view.hdr) throw error;
    view.hdr = false;
    context.configure({device, format: 'rgba16float', alphaMode: 'opaque'});
  }
}
configure();
dynamicRange.addEventListener('change', () => {
  configure();
  redraw();
  keepGoing();
});

/** @type {(code: string) => GPUShaderModule} */
const compile = (code) => {
  const module = device.createShaderModule({code});
  module.getCompilationInfo().then(({messages}) => {
    for (const m of messages) {
      const text = `${m.lineNum}:${m.linePos} ${m.message}`;
      if (m.type === 'error') fail(`Shader error: ${text}`);
      console[m.type === 'error' ? 'error' : 'warn'](text);
    }
  });
  return module;
};

/** @type {(module: GPUShaderModule, entryPoint?: string, constants?: Record<string, number>) => GPUComputePipeline} */
const computePipeline = (module, entryPoint, constants) =>
  device.createComputePipeline({
    layout: 'auto',
    compute: {module, entryPoint, constants},
  });
const traceModule = compile(traceShader);
const photonModule = compile(photonShader);
/** These two, compiled for what's in the scene; see fitPipelines */
/** @type {GPUComputePipeline} */
let tracePipeline;
/** @type {GPUComputePipeline} */
let photonPipeline;
const tilePipeline = computePipeline(compile(tileShader));
const displayModule = compile(displayShader);
const displayPipeline = device.createRenderPipeline({
  layout: 'auto',
  vertex: {module: displayModule},
  fragment: {module: displayModule, targets: [{format: 'rgba16float'}]},
});
const glowModule = compile(glowShader);
// The lens glow's three passes, in order
const glowPipelines = ['downsample', 'blurRows', 'blurColumns'].map((entry) =>
  computePipeline(glowModule, entry),
);
const denoiseModule = compile(denoiseShader);
const [preparePipeline, blurPipeline, reprojectPipeline, resolvePipeline] = [
  'prepare',
  'blur',
  'reproject',
  'resolveImage',
].map((entry) => computePipeline(denoiseModule, entry));

/** @type {(data: ArrayBufferView, usage: number) => GPUBuffer} */
const bufferWith = (data, usage) => {
  const buffer = device.createBuffer({
    size: data.byteLength,
    usage: usage | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
};
// The denoiser's passes reach 1, 2, 4, 8 and 16 pixels apart
const strideBuffers = [1, 2, 4, 8, 16].map((stride) =>
  bufferWith(new Int32Array([stride, 0, 0, 0]), GPUBufferUsage.UNIFORM),
);
/** For rough reflections' lost light; see ggx.js */
const singleBounceBuffer = bufferWith(albedoTable(), GPUBufferUsage.UNIFORM);

// 72 words matching Params in shaders/common.js (69, padded to its vec4f)
const paramsData = new ArrayBuffer(288);
const paramsF32 = new Float32Array(paramsData);
const paramsU32 = new Uint32Array(paramsData);
const paramsBuffer = device.createBuffer({
  size: paramsData.byteLength,
  usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
});

/** Temporal in shaders/denoise.js: the camera history was seen from, and more */
const temporalData = new ArrayBuffer(64);
const temporalF32 = new Float32Array(temporalData);
const temporalU32 = new Uint32Array(temporalData);
const temporalBuffer = device.createBuffer({
  size: temporalData.byteLength,
  usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
});
/**
 * Prior fades out over this many samples after a restart, so from then on
 * the image is only its own samples
 */
const PRIOR_SAMPLES = 16;

/** Caustic photons, traced afresh each frame; see photonGrid in shaders/photons.js */
const photonBuffer = device.createBuffer({
  size: PHOTON_MAP_SIZE * 4,
  usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
});
/** Lights and the glass or mirrors they aim photons at; see photons.js */
/** @type {GPUBuffer | undefined} */
let pairsBuffer;
let pairCount = 0;
let paneCount = 0;
/** The photons' total power, roughly; see photonEmitters in photons.js */
let photonPower = 0;
/** @type {GPUBindGroup} */
let photonBindGroup;

/** @type {GPUBuffer | undefined} */
let objectBuffer;
let objectCount = 0;
/** Where the objects' hierarchy starts in objectBuffer, or NONE */
let objectNodes = 0xffffffff;
/**
 * With fewer balls and plates than this, testing each is quicker than
 * walking a hierarchy
 */
const HIERARCHY_MIN = 40;
let lightCount = 0;
let boundedCount = 0;
/**
 * The scene's sky for sky domes (skyTable in sky.js, or a placeholder), then
 * the teapot (packTeapot in teapot.js); see `tables` in shaders/geometry.js
 * @type {GPUBuffer | undefined}
 */
let tablesBuffer;
const teapotData = packTeapot();
const diamondData = packDiamond();
/** Where the teapot starts in tablesBuffer, in vec4s */
let teapotStart = 0;

// How many tiles adaptive sampling still refines, counted on the GPU and
// copied back to show and to know when to stop
const activeTilesBuffer = device.createBuffer({
  size: 4,
  usage:
    GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
});
const activeTilesRead = device.createBuffer({
  size: 4,
  usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
});
let readingActiveTiles = false;

/** The passes ?timing times, in order */
// Not the display: on Apple GPUs a render pass's time includes waiting for
// the screen, tens of ms
const timedPasses = ['photons', 'trace', 'denoise', 'glow'];
const querySet = timing
  ? device.createQuerySet({type: 'timestamp', count: timedPasses.length * 2})
  : null;
const queryBytes = timedPasses.length * 2 * 8;
const queryResolve = device.createBuffer({
  size: queryBytes,
  usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
});
const queryRead = device.createBuffer({
  size: queryBytes,
  usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
});
let readingTimes = false;
/**
 * With ?timing, each pass's time in ms, averaged over recent frames it ran
 * in; empty otherwise
 * @type {Record<string, number>}
 */
export const passTimes = {};
/** For a pass's descriptor: has the GPU time it, with ?timing */
const timed = (/** @type {string} */ name) => {
  if (!querySet) return {};
  const i = timedPasses.indexOf(name) * 2;
  return {
    timestampWrites: {
      querySet,
      beginningOfPassWriteIndex: i,
      endOfPassWriteIndex: i + 1,
    },
  };
};

/** @type {Record<string, GPUBuffer>} */
let pixelBuffers = {};
/** @type {GPUBindGroup} */
let traceBindGroup;
/** @type {GPUBindGroup} */
let tileBindGroup;
/** @type {GPUBindGroup} */
let displayBindGroup;
/** @type {GPUBindGroup[]} */
let glowBindGroups = [];
/** The denoiser's prepare pass, then its blur passes */
/** @type {GPUBindGroup[]} */
let denoiseBindGroups = [];
/** @type {GPUBindGroup} */
let reprojectBindGroup;
/** @type {GPUBindGroup} */
let resolveBindGroup;
export let width = 0;
export let height = 0;
export let tileCount = 0;

/**
 * Binds buffers in order, or each at the binding it's keyed by
 * @type {(pipeline: GPUPipelineBase, buffers: GPUBuffer[] | Record<number, GPUBuffer>) => GPUBindGroup}
 */
const bindGroup = (pipeline, buffers) =>
  device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: Object.entries(buffers).map(([binding, buffer]) => ({
      binding: Number(binding),
      resource: {buffer},
    })),
  });

/** Makes the bind groups, once every buffer they need exists */
const bind = () => {
  if (
    !tracePipeline ||
    !objectBuffer ||
    !tablesBuffer ||
    !pairsBuffer ||
    !pixelBuffers.sums
  ) {
    return;
  }
  const {sums, moments, tiles, small, rows, glow} = pixelBuffers;
  const {albedoSums, normalDepthSums, normalDepth, albedoSlope} = pixelBuffers;
  const filtered = [pixelBuffers.filtered0, pixelBuffers.filtered1];
  traceBindGroup = bindGroup(tracePipeline, {
    0: paramsBuffer,
    1: objectBuffer,
    2: sums,
    3: moments,
    4: tiles,
    5: photonBuffer,
    6: tablesBuffer,
    7: albedoSums,
    8: normalDepthSums,
    9: singleBounceBuffer,
  });
  photonBindGroup = bindGroup(photonPipeline, {
    0: paramsBuffer,
    1: objectBuffer,
    5: photonBuffer,
    6: tablesBuffer,
    9: singleBounceBuffer,
    10: pairsBuffer,
  });
  tileBindGroup = bindGroup(tilePipeline, [
    paramsBuffer,
    sums,
    moments,
    tiles,
    activeTilesBuffer,
    pixelBuffers.tileFrames,
  ]);
  glowBindGroups = [
    {0: paramsBuffer, 1: sums, 2: filtered[0], 3: small},
    {0: paramsBuffer, 3: small, 4: rows},
    {0: paramsBuffer, 4: rows, 5: glow},
  ].map((buffers, i) => bindGroup(glowPipelines[i], buffers));
  const guides = {0: paramsBuffer, 5: normalDepth, 6: albedoSlope};
  denoiseBindGroups = [
    bindGroup(preparePipeline, {
      ...guides,
      1: sums,
      2: moments,
      3: albedoSums,
      4: normalDepthSums,
      9: filtered[0],
    }),
    // Back and forth, ending in filtered[1]
    ...strideBuffers.map((stride, i) =>
      bindGroup(blurPipeline, {
        ...guides,
        7: stride,
        8: filtered[i % 2],
        9: filtered[(i + 1) % 2],
      }),
    ),
  ];
  reprojectBindGroup = bindGroup(reprojectPipeline, {
    0: paramsBuffer,
    1: sums,
    5: normalDepth,
    9: filtered[0],
    10: pixelBuffers.history,
    11: pixelBuffers.historyGuide,
    12: pixelBuffers.prior,
    13: pixelBuffers.nextHistory,
    14: temporalBuffer,
  });
  // Reuse the idle wavelet buffer for the resolved display and glow.
  resolveBindGroup = bindGroup(resolvePipeline, {
    0: paramsBuffer,
    1: sums,
    2: moments,
    8: filtered[1],
    9: filtered[0],
    13: pixelBuffers.nextHistory,
  });
  displayBindGroup = bindGroup(displayPipeline, [
    paramsBuffer,
    sums,
    tiles,
    glow,
    filtered[0],
    albedoSums,
  ]);
};

/** Sizes the image to the canvas, and makes buffers to match */
export const resize = () => {
  // A frames-in-flight queue of two at full preview size makes expensive
  // fractal shots lag behind the pointer. Bound the moving pixel count.
  const target = navigating
    ? Math.min(
        settings.scale,
        settings.scene === 'planet'
          ? Math.min(
              0.5,
              Math.sqrt(
                85000 / Math.max(1, canvas.clientWidth * canvas.clientHeight),
              ),
            )
          : 0.5,
      )
    : settings.scale;
  // The largest binding uses 32 bytes per pixel. Limit total working memory
  // too, since all the guides and denoiser history together take 208 B/px.
  const area = Math.max(1, canvas.clientWidth * canvas.clientHeight);
  const scale = Math.min(
    target,
    Math.sqrt(
      Math.min(10e6, device.limits.maxStorageBufferBindingSize / 32) / area,
    ),
    device.limits.maxTextureDimension2D /
      Math.max(1, canvas.clientWidth, canvas.clientHeight),
  );
  width = Math.max(1, Math.floor(canvas.clientWidth * scale));
  height = Math.max(1, Math.floor(canvas.clientHeight * scale));
  canvas.width = width;
  canvas.height = height;
  tileCount = Math.ceil(width / 8) * Math.ceil(height / 8);
  for (const b of Object.values(pixelBuffers)) b.destroy();
  /** @type {(size: number) => GPUBuffer} */
  const storage = (size) =>
    device.createBuffer({
      size,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC |
        GPUBufferUsage.COPY_DST,
    });
  const pixels = width * height * 16;
  pixelBuffers = {
    sums: storage(pixels),
    moments: storage(pixels * 2),
    tiles: storage(tileCount * 4),
    tileFrames: storage(tileCount * 4),
    // The lens glow works at one texel per tile
    small: storage(tileCount * 16),
    rows: storage(tileCount * 32),
    glow: storage(tileCount * 16),
    // The denoiser's guides, and two images it filters back and forth
    albedoSums: storage(pixels),
    normalDepthSums: storage(pixels),
    normalDepth: storage(pixels),
    albedoSlope: storage(pixels),
    filtered0: storage(pixels),
    filtered1: storage(pixels),
    // The last frame, moved along as the camera moves; see reproject in
    // shaders/denoise.js
    history: storage(pixels),
    historyGuide: storage(pixels),
    prior: storage(pixels),
    nextHistory: storage(pixels),
  };
  historyView = null;
  bind();
  restart();
};

/** @type {import('./shapes.js').Shape[]} */
let worldObjects = [];
/** @type {number[] | null} */
let renderOrigin = null;

/** @type {(objects: import('./shapes.js').Shape[], lasers?: import('./photons.js').Laser[]) => void} */
export const setObjects = (objects, lasers = []) => {
  worldObjects = objects;
  renderOrigin = null;
  uploadObjects(objects, lasers);
};

/**
 * Sends objects to the GPU: lights first and teapots and diamonds last, as the shader
 * expects, and where photons come from, including lasers
 * @type {(objects: import('./shapes.js').Shape[], lasers?: import('./photons.js').Laser[]) => void}
 */
const uploadObjects = (objects, lasers = []) => {
  const simple = objects.filter((o) => !isBounded(o)).length;
  objectNodes = simple >= HIERARCHY_MIN ? objects.length : 0xffffffff;
  const objectData = packObjects(objects);
  const data =
    simple >= HIERARCHY_MIN
      ? new Float32Array([...objectData, ...packHierarchy(objects, simple)])
      : objectData;
  const pairs = photonEmitters(objects, lasers);
  pairCount = pairs.count;
  photonPower = pairs.power;
  if (!pairsBuffer || pairsBuffer.size < pairs.data.byteLength) {
    pairsBuffer?.destroy();
    pairsBuffer = device.createBuffer({
      size: Math.max(pairs.data.byteLength * 2, 4096),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    bind();
  }
  device.queue.writeBuffer(pairsBuffer, 0, pairs.data);
  lightCount = objects.filter((o) => o.material === LIGHT).length;
  boundedCount = objects.filter(isBounded).length;
  paneCount = objects.filter(
    (o) => o.material === GLASS && o.shape === PLATE,
  ).length;
  objectCount = objects.length - boundedCount;
  // Room to add a few without making a new buffer, which needs new bind
  // groups too
  if (!objectBuffer || objectBuffer.size < data.byteLength) {
    objectBuffer?.destroy();
    objectBuffer = device.createBuffer({
      size: Math.max(data.byteLength * 2, 96 * 64),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    bind();
  }
  device.queue.writeBuffer(objectBuffer, 0, data);
};

/** Sends the scene's sky (skyTable in sky.js), if it has one, the teapot and the diamond */
let envWidth = 0,
  envHeight = 0;
export const setTables = (
  /** @type {Float32Array | null} */ sky,
  width = 0,
  height = 0,
) => {
  envWidth = width;
  envHeight = height;
  const skyData = sky ?? new Float32Array(4);
  teapotStart = skyData.length / 4;
  tablesBuffer?.destroy();
  tablesBuffer = device.createBuffer({
    size:
      skyData.byteLength + teapotData.data.byteLength + diamondData.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(tablesBuffer, 0, skyData);
  device.queue.writeBuffer(tablesBuffer, skyData.byteLength, teapotData.data);
  device.queue.writeBuffer(
    tablesBuffer,
    skyData.byteLength + teapotData.data.byteLength,
    diamondData,
  );
  bind();
};

/** What's in the scene, as the overrides in shaders/geometry.js */
const sceneFeatures = () => {
  /** @type {(test: (o: import('./shapes.js').Shape) => boolean) => number} */
  const has = (test) => +worldObjects.some(test);
  return {
    HAS_PLATES: has((o) => o.shape === PLATE),
    HAS_TEAPOTS: has((o) => o.shape === TEAPOT),
    HAS_DIAMONDS: has((o) => o.shape === DIAMOND),
    HAS_BULBS: has((o) => o.shape === MANDELBULB),
    HAS_FIELDS: has((o) => o.shape > DIAMOND && o.shape !== MANDELBULB),
    HAS_SMOOTH: has(isSmooth),
    HAS_PHOTONS: +(settings.photons && pairCount > 0),
    HAS_DETAIL: +(settings.detail > 0),
    HAS_HIERARCHY: +(objectNodes !== 0xffffffff),
    HAS_ENVIRONMENT: +(envWidth > 0),
  };
};
let fittedTo = '';
/** Compiles the tracing shaders for what's in the scene, if that changed */
const fitPipelines = () => {
  const features = sceneFeatures();
  const key = Object.values(features).join('');
  if (key === fittedTo) return;
  fittedTo = key;
  tracePipeline = computePipeline(traceModule, undefined, features);
  photonPipeline = computePipeline(photonModule, undefined, features);
  bind();
};

let frame = 0;
let randomSeed = 0;
export let samplesPerPixel = 0;
let samplesPerFrame = 1;
// Set when something only the display uses changes, to redraw even when
// paused or done
let redrawSoon = false;
/** Tiles still refining, as of the last count read back; -1 until then */
export let activeTiles = -1;
// Counts once per restart, so counts from before one are ignored
let restarts = 0;
// True while the camera or an object is moving, so frames stay quick
let moving = false;
export let navigating = false;
let settleAt = 0;
let rowOffset = 0;
let sweepSeed = 0;
let sweepGeneration = 0;
const photonCount = () =>
  navigating || settings.quality === 'interactive'
    ? PHOTONS / 4
    : settings.quality === 'final'
      ? PHOTONS * 2
      : PHOTONS;
// At most two frames are queued on the GPU: enough that it never waits for
// the next, few enough that the camera stays responsive
let framesInFlight = 0;
// When the GPU last finished a frame
let lastDone = 0;
/** When the samples started */
export let startTime = performance.now();
// When the denoiser last ran
let lastDenoise = 0;
// Whether sampling was done or paused as of the last frame
let wasStopped = false;
/**
 * The view the denoiser's history was seen from, or null when there's no
 * history to use
 * @type {FrameView | null}
 */
let historyView = null;

/**
 * Throws the samples away and starts again. While something is moving,
 * frames take one sample each, so they keep up with it.
 */
export const restart = (isMoving = false) => {
  if (!isMoving) historyView = null;
  if (isMoving) settleAt = performance.now() + 280;
  rowOffset = 0;
  samplesPerFrame = 1;
  frame = 0;
  samplesPerPixel = 0;
  activeTiles = -1;
  restarts++;
  startTime = performance.now();
  moving ||= isMoving;
};

/** Draws the image again, after something only the display uses changes */
export const redraw = () => {
  redrawSoon = true;
};

/**
 * After a change that can only make tiles need more samples, not fewer:
 * keeps the samples, but has every tile checked again
 */
export const keepGoing = () => {
  restarts++;
  activeTiles = -1;
};

/** Whether sampling has finished */
export const isDone = () =>
  samplesPerPixel >= settings.spp || activeTiles === 0;

/**
 * What a frame shows, besides settings: the camera's position and unit
 * forward, right and up vectors, the image's height at distance 1, the lens
 * and focus, the bumps' scale, how many scatters gather photons, and the
 * selected object's index on the GPU (or -1)
 * @typedef {{
 *   position: number[], forward: number[], right: number[], up: number[],
 *   zoom: number, lensRadius: number, focus: number, detailScale: number,
 *   air: number[], fog: number, planetId: number,
 *   gathers: number, selected: number, exporting?: boolean,
 * }} FrameView
 */

/** The camera's right and up vectors, scaled to the image plane at distance 1 */
const imagePlane = (/** @type {FrameView} */ v) => ({
  right: v.right.map((r) => (r * v.zoom * width) / height),
  up: v.up.map((u) => u * v.zoom),
});

/** Fills in Params in shaders/common.js */
const writeParams = (
  /** @type {FrameView} */ v,
  hdr = view.hdr,
  overlays = true,
) => {
  // The planet scene has no lasers. Move its whole world, including
  // emitters, into the eye frame only when the eye or objects change.
  if (
    v.planetId >= 0 &&
    (!renderOrigin || v.position.some((x, i) => x !== renderOrigin?.[i]))
  ) {
    uploadObjects(relativeToEye(worldObjects, v.position));
    renderOrigin = v.position;
  }
  paramsF32.set(renderOrigin ? [0, 0, 0] : v.position, 0);
  paramsU32[3] = frame;
  paramsF32.set(v.forward, 4);
  paramsU32[7] = sweepSeed;
  const {right, up} = imagePlane(v);
  paramsF32.set(right, 8);
  paramsU32[11] = samplesPerFrame;
  paramsF32.set(up, 12);
  paramsU32[15] = ['mis', 'light', 'bsdf'].indexOf(settings.sampling);
  paramsF32[16] = navigating ? 20 : settings.clamp || 1e30;
  paramsU32[17] = objectCount;
  paramsU32[18] = width;
  paramsU32[19] = height;
  paramsF32[20] = hdr ? Math.max(1, settings.headroom) : 1;
  paramsU32[21] = hdr ? 3 : toneCurves.indexOf(settings.tone);
  paramsF32[22] = v.fog;
  paramsF32[23] = settings.dispersion;
  paramsF32[24] = settings.noise;
  paramsU32[25] = +(overlays && view.showTiles);
  paramsF32[26] = 2 ** settings.exposure;
  paramsF32[27] = v.lensRadius;
  paramsF32[28] = v.focus;
  paramsU32[29] = lightCount;
  paramsF32[30] = settings.fogForward;
  paramsF32[31] = settings.fogBlue;
  paramsF32[32] = settings.detail;
  paramsF32[33] = v.detailScale;
  paramsF32[34] = settings.glow;
  paramsF32[35] = settings.vignette;
  paramsU32[36] = +settings.denoise;
  paramsU32[37] = v.selected < 0 ? 0xffffffff : v.selected;
  paramsU32[38] = teapotStart;
  paramsU32[39] = teapotStart + teapotData.trianglesStart;
  paramsU32[40] = boundedCount;
  paramsF32[41] = settings.grain;
  paramsF32[42] = settings.aberration;
  paramsU32[43] = teapotStart + teapotData.data.length / 4;
  paramsF32[44] = settings.contrast;
  paramsU32[45] = settings.photons ? pairCount : 0;
  // Shrinking each frame, so the blur fades as photons add up (Knaus and
  // Zwicker's progressive photon mapping, with alpha 2/3)
  paramsF32[46] = PHOTON_RADIUS * v.detailScale * (frame + 1) ** (-1 / 6);
  paramsF32[47] = photonPower / photonCount();
  paramsU32[48] = paneCount;
  paramsU32[49] = v.gathers;
  paramsU32[50] = objectNodes;
  paramsF32[51] = settings.wisps;
  paramsF32[52] = settings.wispSize;
  paramsU32[53] = photonCount();
  paramsU32[54] = rowOffset;
  paramsF32[55] = navigating ? 1 : settings.strength;
  paramsF32.set(whiteBalance(settings.temperature, settings.tint), 56);
  paramsF32[59] = settings.saturation;
  paramsU32[60] = +(settings.quality === 'final' && !navigating);
  paramsU32[61] = envWidth;
  paramsU32[62] = envHeight;
  paramsF32[63] = (settings.rotation * Math.PI) / 180;
  paramsF32.set(v.air, 64);
  if (renderOrigin)
    for (let i = 0; i < 3; i++) paramsF32[64 + i] = v.air[i] - renderOrigin[i];
  paramsF32[69] = Math.max(0, Math.min(1, settings.minerals));
  paramsF32[70] = Math.max(0, Math.min(1, settings.translucency));
  paramsU32[71] = v.planetId;
  device.queue.writeBuffer(paramsBuffer, 0, paramsData);
};

// Split expensive stills into tile-aligned bands of about this many samples.
// Motion keeps its low-res history and uses one dispatch to minimise
// interaction latency.
const BAND_SAMPLES = 400000;
const isBanded = () => !navigating && width * height > BAND_SAMPLES;
const batchRows = () =>
  isBanded()
    ? Math.max(1, Math.floor(BAND_SAMPLES / (width * 8 * samplesPerFrame)))
    : Math.ceil(height / 8);
/**
 * Samples per sweep of bands, doubling up to this. The more each pixel takes
 * at once, the less the GPU waits for its longest paths (see main in
 * shaders/trace.js). With photons it stays at one, since a sweep shares one
 * photon map, and fresh ones are what smooths caustics.
 */
const SWEEP_SAMPLES = 16;

/** Adds samples, then shows them. With trace false, only shows them. */
const render = (
  /** @type {FrameView} */ v,
  trace = true,
  hdr = view.hdr,
  output = /** @type {GPUTexture | null} */ (null),
) => {
  if (trace && rowOffset === 0) {
    sweepSeed = randomSeed++;
    sweepGeneration = restarts;
    fitPipelines();
  }
  writeParams(v, hdr, !v.exporting);
  const encoder = device.createCommandEncoder();
  const groups = [Math.ceil(width / 8), Math.ceil(height / 8)];
  if (trace) {
    // Share one photon map and one adaptive test across the entire sweep.
    const first = rowOffset === 0;
    if (first) encoder.clearBuffer(activeTilesBuffer);
    const photons = first && settings.photons && pairCount > 0;
    if (photons) encoder.clearBuffer(photonBuffer, 0, PHOTON_CELLS * 4);
    // Photons first, for the trace to gather
    if (photons) {
      const pass = encoder.beginComputePass(timed('photons'));
      pass.setPipeline(photonPipeline);
      pass.setBindGroup(0, photonBindGroup);
      pass.dispatchWorkgroups(photonCount() / 64);
      pass.end();
    }
    // Pick the tiles that still need samples, then sample them
    const pass = encoder.beginComputePass(timed('trace'));
    if (first) {
      pass.setPipeline(tilePipeline);
      pass.setBindGroup(0, tileBindGroup);
      pass.dispatchWorkgroups(...groups);
    }
    pass.setPipeline(tracePipeline);
    pass.setBindGroup(0, traceBindGroup);
    const rows = Math.min(Math.ceil((height - rowOffset) / 8), batchRows());
    pass.dispatchWorkgroups(groups[0], rows);
    pass.end();
    rowOffset += rows * 8;
    if (rowOffset < height) {
      device.queue.submit([encoder.finish()]);
      return;
    }
    rowOffset = 0;
  }
  const readActiveTiles = trace && !readingActiveTiles;
  if (readActiveTiles) {
    encoder.copyBufferToBuffer(activeTilesBuffer, 0, activeTilesRead, 0, 4);
  }

  // Every frame while the image changes fast; after that, a few times a
  // second is plenty, and leaves the GPU to sampling
  const now = performance.now();
  if (
    settings.denoise &&
    (!trace || samplesPerPixel < 64 || now - lastDenoise > 150)
  ) {
    lastDenoise = now;
    // At a restart, move the last frame's image to this view; see
    // reproject in shaders/denoise.js
    const reproject = trace && frame === 0;
    if (!historyView) encoder.clearBuffer(pixelBuffers.prior);
    const then = historyView ?? v;
    temporalF32.set(
      then.position.map((x, i) => x - (renderOrigin?.[i] ?? 0)),
      0,
    );
    temporalU32[3] = +(reproject && !!historyView);
    temporalF32.set(then.forward, 4);
    const samples = samplesPerPixel + (trace ? samplesPerFrame : 0);
    temporalF32[7] = Math.max(0, 1 - samples / PRIOR_SAMPLES);
    temporalF32.set(imagePlane(then).right, 8);
    temporalF32.set(imagePlane(then).up, 12);
    device.queue.writeBuffer(temporalBuffer, 0, temporalData);
    historyView = v;

    const pass = encoder.beginComputePass(timed('denoise'));
    for (const [i, group] of denoiseBindGroups.entries()) {
      pass.setPipeline(i ? blurPipeline : preparePipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(...groups);
      if (i === 0) {
        pass.setPipeline(reprojectPipeline);
        pass.setBindGroup(0, reprojectBindGroup);
        pass.dispatchWorkgroups(...groups);
      }
    }
    pass.setPipeline(resolvePipeline);
    pass.setBindGroup(0, resolveBindGroup);
    pass.dispatchWorkgroups(...groups);
    pass.end();
    const {history, historyGuide, nextHistory, normalDepth} = pixelBuffers;
    encoder.copyBufferToBuffer(nextHistory, 0, history, 0, history.size);
    encoder.copyBufferToBuffer(normalDepth, 0, historyGuide, 0, history.size);
  } else if (!settings.denoise) {
    // The camera may move while the denoiser is off
    historyView = null;
  }

  if (settings.glow > 0) {
    const pass = encoder.beginComputePass(timed('glow'));
    for (const [i, pipeline] of glowPipelines.entries()) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, glowBindGroups[i]);
      pass.dispatchWorkgroups(Math.ceil(width / 64), Math.ceil(height / 64));
    }
    pass.end();
  }

  const display = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: (output ?? context.getCurrentTexture()).createView(),
        loadOp: 'clear',
        storeOp: 'store',
      },
    ],
  });
  display.setPipeline(displayPipeline);
  display.setBindGroup(0, displayBindGroup);
  display.draw(3);
  display.end();
  const readTimes = querySet && !readingTimes;
  if (readTimes) {
    encoder.resolveQuerySet(querySet, 0, querySet.count, queryResolve, 0);
    encoder.copyBufferToBuffer(queryResolve, 0, queryRead, 0, queryBytes);
  }
  device.queue.submit([encoder.finish()]);
  if (readTimes) {
    readingTimes = true;
    queryRead.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(queryRead.getMappedRange());
      for (const [i, name] of timedPasses.entries()) {
        const ms = Number(t[2 * i + 1] - t[2 * i]) / 1e6;
        // Passes that didn't run this frame leave both at 0
        if (ms > 0) passTimes[name] = 0.9 * (passTimes[name] ?? ms) + 0.1 * ms;
      }
      queryRead.unmap();
      readingTimes = false;
    });
  }
  if (readActiveTiles) {
    readingActiveTiles = true;
    const restartsThen = sweepGeneration;
    activeTilesRead.mapAsync(GPUMapMode.READ).then(() => {
      const count = new Uint32Array(activeTilesRead.getMappedRange())[0];
      activeTilesRead.unmap();
      readingActiveTiles = false;
      if (restartsThen === restarts) activeTiles = count;
    });
  }

  if (trace) {
    frame++;
    samplesPerPixel += samplesPerFrame;
  }
};

/**
 * Called every animation frame: adds samples unless sampling is done or
 * paused, as many as the GPU keeps up with, or redraws if asked to
 */
export const step = (/** @type {() => FrameView} */ describe) => {
  const navigate =
    performance.now() < settleAt &&
    (settings.scale > 0.5 || settings.scene === 'planet');
  if (navigate !== navigating && !view.paused) {
    navigating = navigate;
    resize();
  }
  const done = isDone();
  // Once sampling stops, denoise the final samples, since it skips some
  // frames while sampling
  const stopped = rowOffset === 0 && (done || view.paused);
  if (stopped && !wasStopped) redrawSoon = true;
  wasStopped = stopped;
  if (framesInFlight < 2 && !stopped) {
    if (rowOffset === 0) {
      if (moving || (isBanded() && settings.photons && pairCount)) {
        samplesPerFrame = 1;
      } else if (isBanded() && frame) {
        samplesPerFrame = Math.min(2 * samplesPerFrame, SWEEP_SAMPLES);
      }
      samplesPerFrame = Math.min(
        samplesPerFrame,
        settings.spp - samplesPerPixel,
      );
    }
    const generation = restarts;
    const wasMoving = moving;
    moving = false;
    framesInFlight++;
    const submitted = performance.now();
    render(describe());
    device.queue.onSubmittedWorkDone().then(() => {
      framesInFlight--;
      // Take more samples per frame while the GPU keeps up, fewer when it
      // doesn't. Moving the camera goes back to one, to stay responsive.
      // It started on the GPU when submitted or when the one before it
      // finished, whichever was later.
      const now = performance.now();
      const ms = now - Math.max(submitted, lastDone);
      lastDone = now;
      if (wasMoving || generation !== restarts || rowOffset || isBanded())
        return;
      if (ms < 25) samplesPerFrame++;
      else if (ms > 40) samplesPerFrame = Math.max(1, samplesPerFrame - 1);
    });
    redrawSoon = false;
  } else if (redrawSoon && framesInFlight < 2 && frame && !rowOffset) {
    render(describe(), false);
    redrawSoon = false;
  }
};

/** @type {(v:FrameView,jpeg:boolean)=>Promise<Blob>} */
async function captureHDR(v, jpeg) {
  // Keep the full floating-point display result. Canvas toBlob would
  // discard extended values before the encoder could see them.
  const w = width,
    h = height;
  const bytesPerRow = Math.ceil((w * 8) / 256) * 256;
  const texture = device.createTexture({
    size: [w, h],
    format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const buffer = device.createBuffer({
    size: bytesPerRow * h,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  let pixels;
  try {
    render(v, false, true, texture);
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture}, {buffer, bytesPerRow}, [w, h]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    pixels = buffer.getMappedRange().slice(0);
  } finally {
    texture.destroy();
    buffer.destroy();
  }
  const worker = new Worker(new URL('./export-worker.js', import.meta.url), {
    type: 'module',
  });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({data}) =>
        data.error ? reject(Error(data.error)) : resolve(data.blob);
      worker.onerror = (e) => reject(Error(e.message));
      worker.postMessage({jpeg, pixels, width: w, height: h, bytesPerRow}, [
        pixels,
      ]);
    });
  } finally {
    worker.terminate();
  }
}

/** Capture a complete sweep without editor overlays.
 * @type {(v:FrameView,hdr?:boolean,jpeg?:boolean)=>Promise<{blob:Blob,samples:number}|null>} */
export const capture = async (v, hdr = view.hdr, jpeg = false) => {
  // Pause requests finish their current sweep. Wait for its last band
  // before exporting so all rows use the same camera and sample budget.
  const generation = restarts;
  while (rowOffset || (!frame && !view.paused)) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (failure || generation !== restarts) return null;
  }
  if (!frame) return null;
  const samples = samplesPerPixel;
  const clean = {...v, selected: -1, exporting: true};
  if (hdr) return {blob: await captureHDR(clean, jpeg), samples};
  render(clean, false, false);
  redrawSoon = true;
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ? {blob, samples} : null)),
  );
};
