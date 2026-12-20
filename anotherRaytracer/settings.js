// Everything the panel changes. Settings that differ from their defaults are
// kept in the URL, so a view can be shared or reloaded.

import {scenes} from './scenes.js';

export const qualities = {
  interactive: {scale: 0.5, spp: 128, noise: 0.04, clamp: 20, strength: 1},
  preview: {scale: 1, spp: 512, noise: 0.015, clamp: 50, strength: 1},
  final: {scale: 2, spp: 4096, noise: 0, clamp: 0, strength: 0.45},
};

export const defaults = {
  quality: 'preview',
  temperature: 6500,
  tint: 0,
  saturation: 1,
  strength: 1,
  /** See `scenes` in scenes.js */
  scene: 'shafts',
  environment: 'off',
  environmentEV: 0,
  rotation: 0,
  /** 'mis', 'light' or 'bsdf'; see `sampling` in shaders/common.js */
  sampling: 'mis',
  /** Caustics from photons, or only from paths from the camera; see photons.js */
  photons: true,
  /** Cap on bounced light per sample; 0 for none. See `maxIndirect` in shaders/common.js */
  clamp: 50,
  /** Rendered pixels per CSS pixel. 2 is sharp on retina screens, but 4x slower. */
  scale: 1,
  /** Stop refining after this many samples per pixel */
  spp: 512,
  /**
   * In HDR, how many times brighter than white lights may get. Browsers don't
   * say how much headroom the screen has; brighter than it just clips.
   */
  headroom: 8,
  /**
   * Adaptive sampling stops refining a tile once its noise is below this, in
   * display brightness from 0 to 1; 0 to refine everything. See
   * `noiseThreshold` in shaders/common.js
   */
  noise: 0.015,
  /** How strongly glass splits light into rainbows. See `dispersion` in shaders/common.js. Scenes can change this default. */
  dispersion: 1,
  /** Show the image denoised; see shaders/denoise.js */
  denoise: true,
  /** Fog density; see `fogDensity` in shaders/common.js. Scenes can change this default. */
  fog: 0,
  /** Which way fog scatters, -1 to 1; see `fogForward` in shaders/common.js. Scenes can change this default. */
  fogForward: 0,
  /** How uneven fog is, 0 to 1; see `fogWisps` in shaders/common.js. Scenes can change this default. */
  wisps: 0,
  /** How big fog's wisps are, in world units. Scenes can change this default. */
  wispSize: 20,
  /** 0 for gray fog, up to 1 for sky blue; see `fogBlue` in shaders/common.js. Scenes can change this default. */
  fogBlue: 0,
  // Planet-only surface response. Zero preserves the original finish.
  minerals: 0,
  translucency: 0,
  /** How uneven surfaces are, 0 for mathematically smooth; see `detail` in shaders/common.js */
  detail: 1,
  /** The fraction of light the lens spreads into a glow; see shaders/glow.js */
  glow: 0.005,
  /** How SDR screens show brightness over 1: 'filmic', 'ease' or 'clip'; see `toneMap` in shaders/common.js */
  tone: 'filmic',
  /** Darkening toward the corners, 0 to 1; see `vignette` in shaders/common.js */
  vignette: 0.3,
  /** Deepens shadows and brightens highlights, 1 for none; see applyContrast in shaders/tone.js. Scenes can change this default. */
  contrast: 1.1,
  /** Film grain, as a fraction of white; see `grain` in shaders/common.js */
  grain: 0.002,
  /** Colored fringes toward the corners; see `aberration` in shaders/common.js */
  aberration: 0,
  /** Brightens or darkens the display, in stops (doublings). Scenes can change this default. */
  exposure: 0,
  /**
   * Depth of field: the camera lens's radius, as a fraction of the distance
   * in focus, so close-ups blur as much as wide views. 0 keeps everything
   * sharp. Click the image to focus (not the sky). Scenes can change this
   * default.
   */
  dof: 0,
  /** The camera's field of view, top to bottom, in degrees. Each scene sets its own default. */
  fov: 36,
};
/** @typedef {typeof defaults} Settings */

/** settings.tone's choices, in the order of params.toneMap */
export const toneCurves = ['clip', 'ease', 'filmic'];

export const urlParams = new URLSearchParams(location.search);

/** @type {Settings} */
export const settings = {...defaults};
for (const [key, value] of Object.entries(defaults)) {
  const param = urlParams.get(key);
  if (param === null) continue;
  if (typeof value === 'number' && !Number.isFinite(Number(param))) {
    urlParams.delete(key);
    continue;
  }
  Object.assign(settings, {
    [key]:
      typeof value === 'number'
        ? Number(param)
        : typeof value === 'boolean'
          ? param === 'true'
          : param,
  });
}
if (!Object.hasOwn(scenes, settings.scene)) settings.scene = defaults.scene;
if (!Object.hasOwn(qualities, settings.quality))
  settings.quality = defaults.quality;

export const preset = () =>
  qualities[/** @type {keyof typeof qualities} */ (settings.quality)];
export const applyQuality = () =>
  Object.assign(settings, preset(), {denoise: true});
const sceneDefaults = new Map();
function currentDefaults() {
  if (!sceneDefaults.has(settings.scene)) {
    const {camera, defaults} = scenes[settings.scene]();
    const fov = +((360 / Math.PI) * Math.atan(camera.zoom / 2)).toFixed(2);
    sceneDefaults.set(settings.scene, {fov, ...defaults});
  }
  return sceneDefaults.get(settings.scene);
}

/** Settings each scene can pick its own default for; see `Scene` in scenes.js */
const sceneKeys = [
  'environment',
  'environmentEV',
  'rotation',
  'fog',
  'fogForward',
  'fogBlue',
  'minerals',
  'translucency',
  'wisps',
  'wispSize',
  'dof',
  'fov',
  'dispersion',
  'exposure',
  'contrast',
  'detail',
  ...Object.keys(qualities.preview),
];
/** The default for a setting in this scene, which the URL leaves out */
const sceneDefault = (/** @type {string} */ key) =>
  currentDefaults()[key] ??
  preset()[/** @type {keyof typeof qualities.preview} */ (key)] ??
  defaults[/** @type {keyof Settings} */ (key)];

/** Sets sceneKeys to this scene's defaults, except ones the URL sets if keepUrl */
export const useSceneDefaults = (keepUrl = false) => {
  for (const key of sceneKeys) {
    if (keepUrl && urlParams.has(key)) continue;
    Object.assign(settings, {[key]: sceneDefault(key)});
  }
};
useSceneDefaults(true);

export const saveSettings = () => {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(settings)) {
    if (
      (key === 'environment' && value === 'local') ||
      value === sceneDefault(key)
    )
      url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  history.replaceState(null, '', url);
};

/** @type {Record<string, number>} */
const saveTimers = {};
/**
 * Puts value() in the URL as name, or leaves name out if it's null, once it
 * stops changing, since browsers limit how often the URL can change
 */
export const saveParamSoon = (
  /** @type {string} */ name,
  /** @type {() => string | null} */ value,
) => {
  clearTimeout(saveTimers[name]);
  saveTimers[name] = window.setTimeout(() => {
    const url = new URL(location.href);
    const v = value();
    if (v === null) url.searchParams.delete(name);
    else url.searchParams.set(name, v);
    history.replaceState(null, '', url);
  }, 300);
};

/** Settings that aren't kept in the URL */
export const view = {
  paused: false,
  /** Highlight the tiles adaptive sampling is still refining */
  showTiles: false,
  hdr: false,
};
