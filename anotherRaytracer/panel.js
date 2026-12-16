// The settings panel, and what each kind of change does to the image.

import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {frameView, resetCamera} from './camera.js';
import {addObjectsFolder, saveEdits, select} from './editor.js';
import * as renderer from './renderer.js';
import {captions, scenes} from './scenes.js';
import {
  applyQuality,
  qualities,
  defaults,
  saveSettings,
  settings,
  useSceneDefaults,
  view,
} from './settings.js';
import {looks} from './photography.js';
import {environments} from './environment.js';
import {loadScene, scene, refreshEnvironment, objectsChanged} from './world.js';

/** Settings changes that need the image started over */
export const changed = () => {
  saveSettings();
  renderer.restart();
};

/** Settings changes that only change how the image is shown */
export const displayChanged = () => {
  saveSettings();
  renderer.redraw();
};

/**
 * Adaptive sampling measures noise as displayed, so after the display gets
 * brighter, tiles that looked done may need more samples
 */
export const brightnessChanged = () => {
  displayChanged();
  renderer.keepGoing();
};

/**
 * A lower noise target or more samples just keeps going, without starting
 * over
 */
const keepGoing = () => {
  saveSettings();
  renderer.keepGoing();
};

const caption = /** @type {HTMLElement} */ (document.querySelector('#caption'));
let captionTimer = 0;
/** Shows what the scene is for a few seconds, longer if hovered */
const showCaption = () => {
  const name = settings.scene;
  /** @type {HTMLElement} */ (caption.querySelector('b')).textContent = name;
  /** @type {HTMLElement} */ (caption.querySelector('span')).textContent =
    captions[/** @type {keyof typeof captions} */ (name)] ?? '';
  caption.classList.remove('hidden');
  clearTimeout(captionTimer);
  captionTimer = window.setTimeout(() => caption.classList.add('hidden'), 6000);
};
caption.addEventListener('pointerenter', () => clearTimeout(captionTimer));
caption.addEventListener('pointerleave', showCaption);

/** Shows the scene settings.scene names, from the start */
export const showScene = () => {
  loadScene();
  resetCamera();
  select(-1);
  saveEdits();
  showCaption();
};

/** Downloads an SDR PNG */
const saveImage = async () => {
  const result = await renderer.capture(frameView());
  if (!result) return;
  const {blob, samples} = result;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `anotherRaytracer-${settings.scene}-${samples}spp.png`;
  link.click();
  URL.revokeObjectURL(link.href);
};

const gui = new GUI({title: 'Another Raytracer'});
if (innerWidth < 600) gui.close();

/** Puts every setting but the scene back to its default, or the scene's */
const useDefaults = (quality = defaults.quality) => {
  Object.assign(settings, defaults, {scene: settings.scene, quality});
  useSceneDefaults();
  saveSettings();
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
};

const sceneControl = gui
  .add(settings, 'scene', Object.keys(scenes))
  .name('scene (← →)')
  .onChange(() => {
    // Each scene starts with its own settings, not the last scene's
    useDefaults(settings.quality);
    showScene();
  });

/** Opens the scene step places after this one in the list (or before, if negative) */
export const nextScene = (/** @type {number} */ step) => {
  const names = Object.keys(scenes);
  const i = names.indexOf(settings.scene) + step;
  sceneControl.setValue(names[(i + names.length) % names.length]);
};
/** @type {HTMLElement} */ (caption.querySelector('.prev')).onclick = () =>
  nextScene(-1);
/** @type {HTMLElement} */ (caption.querySelector('.next')).onclick = () =>
  nextScene(1);
gui
  .add(settings, 'quality', Object.keys(qualities))
  .name('quality')
  .onChange(() => {
    applyQuality();
    saveSettings();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    renderer.resize();
  });
gui.add(view, 'paused').name('pause (space)').listen();
gui.add({reset: resetCamera}, 'reset').name('reset view (r)');
gui
  .add(
    {
      resetSettings: () => {
        useDefaults();
        refreshEnvironment();
        // Pixel scale may have changed
        renderer.resize();
      },
    },
    'resetSettings',
  )
  .name('reset settings');
gui.add({saveImage}, 'saveImage').name('save image');
gui
  .add(settings, 'dof', 0, 0.05, 0.001)
  .name('depth of field (click to focus)')
  .onChange(changed);
gui.add(settings, 'fog', 0, 0.02, 0.0001).onChange(changed);
gui
  .add(settings, 'exposure', -4, 4, 0.05)
  .name('exposure (stops)')
  .onChange(brightnessChanged);

const lighting = gui.addFolder('HDR environment').close();
const presets = ['off', 'studio', 'loft', 'dusk', 'local'];
const switchMap = () => {
  refreshEnvironment();
  saveSettings();
};
const mapControl = lighting
  .add(settings, 'environment', presets)
  .name('lighting')
  .onChange(switchMap)
  .listen();
const localOption = mapControl.$select.options[presets.indexOf('local')];
localOption.disabled = true;
lighting
  .add(settings, 'environmentEV', -8, 5, 0.05)
  .name('intensity (EV)')
  .onChange(() => {
    saveSettings();
    objectsChanged();
  });
lighting
  .add(settings, 'rotation', -180, 180, 1)
  .name('rotation (°)')
  .onChange(changed);
const input = document.createElement('input');
input.type = 'file';
input.hidden = true;
document.body.append(input);
input.accept = '.hdr';
const loadMap = lighting
  .add({open: () => input.click()}, 'open')
  .name('open local .hdr');
input.onchange = () => {
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';
  if (file.size > 256 * 1024 ** 2) {
    alert('Choose an HDR file under 256 MB');
    return;
  }
  const worker = new Worker(new URL('./hdr-worker.js', import.meta.url), {
    type: 'module',
  });
  loadMap.disable().name('reading HDR…');
  const finish = () => {
    worker.terminate();
    loadMap.enable().name('open local .hdr');
  };
  worker.onerror = () => {
    finish();
    alert('Could not decode this panorama');
  };
  worker.onmessage = ({data}) => {
    finish();
    if (data.error) {
      alert(data.error);
      return;
    }
    environments.set('local', data);
    settings.environment = 'local';
    localOption.disabled = false;
    switchMap();
  };
  worker.postMessage(file);
};
addObjectsFolder(gui);

// The rest: finer control of light and display, and for comparing methods
// and trading speed for accuracy
const advanced = gui.addFolder('Advanced').close();

const light = advanced.addFolder('Light');
light
  .add(settings, 'fogForward', -0.9, 0.9, 0.05)
  .name('fog scatters forward')
  .onChange(changed);
light.add(settings, 'fogBlue', 0, 1, 0.05).name('fog blue').onChange(changed);
light.add(settings, 'wisps', 0, 1, 0.05).name('fog wisps').onChange(changed);
light
  .add(settings, 'wispSize', 1, 100, 1)
  .name('fog wisp size')
  .onChange(changed);
light
  .add(settings, 'dispersion', 0, 5, 0.1)
  .name('glass dispersion')
  .onChange(changed);
light
  .add(settings, 'detail', 0, 3, 0.1)
  .name('surface detail')
  .onChange(changed);

const display = advanced.addFolder('Display');
// Applying a look fills the ordinary controls, which stay independently
// editable and are saved as values in the URL.
const look = {preset: ''};
const lookControl = display
  .add(look, 'preset', ['', ...Object.keys(looks)])
  .name('apply look')
  .onChange(() => {
    if (!look.preset) return;
    const values = looks[/** @type {keyof typeof looks} */ (look.preset)];
    Object.assign(settings, values, {
      exposure: +((scene.defaults?.exposure ?? 0) + values.exposure).toFixed(2),
    });
    look.preset = '';
    lookControl.updateDisplay();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    brightnessChanged();
  });
display
  .add(settings, 'temperature', 2000, 12000, 50)
  .name('white balance (K)')
  .onChange(brightnessChanged);
display
  .add(settings, 'tint', -1, 1, 0.01)
  .name('green / magenta')
  .onChange(brightnessChanged);
display.add(settings, 'saturation', 0, 2, 0.01).onChange(brightnessChanged);
display
  .add(settings, 'strength', 0, 1, 0.05)
  .name('denoise mix')
  .onChange(displayChanged);
display
  .add(settings, 'denoise')
  .name('denoise (d)')
  .onChange(displayChanged)
  .listen();
display
  .add(settings, 'glow', 0, 0.2, 0.005)
  .name('lens glow')
  .onChange(displayChanged);
display.add(settings, 'vignette', 0, 1, 0.05).onChange(displayChanged);
display
  .add(settings, 'contrast', 0.8, 2, 0.05)
  .onChange(brightnessChanged)
  .listen();
display
  .add(settings, 'grain', 0, 0.1, 0.005)
  .name('film grain')
  .onChange(displayChanged);
display
  .add(settings, 'aberration', 0, 0.01, 0.0005)
  .name('color fringes')
  .onChange(displayChanged);
display
  .add(settings, 'tone', {
    filmic: 'filmic',
    'ease into white': 'ease',
    clip: 'clip',
  })
  .name('SDR tone curve (t)')
  .onChange(brightnessChanged)
  .listen();

display
  .add(settings, 'headroom', 1, 16, 0.5)
  .name('HDR headroom')
  .onChange(brightnessChanged);

const sampling = advanced.addFolder('Sampling');
sampling
  .add(settings, 'sampling', {
    'both (MIS)': 'mis',
    'aim at lights': 'light',
    'random bounces': 'bsdf',
  })
  .name('method')
  .onChange(changed);
sampling
  .add(settings, 'photons')
  .name('photons for caustics')
  .onChange(changed);
sampling
  .add(settings, 'clamp', 0, 100, 1)
  .name('indirect clamp (0: none)')
  .onChange(changed);
sampling
  .add(settings, 'scale', 0.25, 2, 0.25)
  .name('pixel scale')
  .onChange(() => {
    saveSettings();
    renderer.resize();
  });
sampling
  .add(settings, 'noise', 0, 0.1, 0.005)
  .name('noise target (0: none)')
  .onChange(keepGoing);
sampling
  .add(settings, 'spp', 16, 16384, 16)
  .name('max spp')
  .onChange(keepGoing);
sampling
  .add(view, 'showTiles')
  .name('show refining tiles (n)')
  .onChange(renderer.redraw)
  .listen();
