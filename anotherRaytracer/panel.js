// The settings panel, and what each kind of change does to the image.

import {home, resetNavigation} from './planet.js';
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {
  camera,
  cameraMoved,
  frameView,
  resetCamera,
  sunView,
} from './camera.js';
import {addObjectsFolder, objectsEdited, saveEdits, select} from './editor.js';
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

const caption = /** @type {HTMLElement} */ (document.querySelector('#caption'));
let captionTimer = 0;
/** Shows what the scene is for a few seconds, longer if hovered */
const showCaption = () => {
  const name = settings.scene;
  /** @type {HTMLElement} */ (document.querySelector('#hints')).textContent =
    matchMedia('(pointer: coarse)').matches
      ? scene.atmosphere
        ? 'Drag the scene · pinch to zoom · double-tap to approach'
        : 'drag: orbit · pinch: zoom · two fingers: pan · tap: select and focus'
      : scene.atmosphere
        ? 'Drag the scene · scroll to zoom · double-click to approach · Globe to explore · Z to go back · Shift + Option/Alt-drag upward to straighten'
        : 'drag: orbit · shift/right drag: pan · scroll: zoom · ' +
          'click: select and focus · ← →: scenes · space: pause · r: reset view';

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
  resetNavigation();
  showMapSettings();
  resetCamera();
  select(-1);
  saveEdits();
  showCaption();
};

const saveImage = async (
  /** @type {'HDR JPG'|'HDR PNG'|'SDR PNG'} */ format,
) => {
  const jpeg = format === 'HDR JPG';
  const hdr = format !== 'SDR PNG';
  const sceneName = settings.scene;
  const button = save;
  formatMenu.disabled = true;
  button.disable().name('saving…');
  try {
    const result = await renderer.capture(frameView(), hdr, jpeg);
    if (!result)
      throw Error(
        'No complete frame available. Try again after rendering starts.',
      );
    const {blob, samples} = result;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `anotherRaytracer-${sceneName}-${samples}spp-${hdr ? 'HDR' : 'SDR'}.${jpeg ? 'jpg' : 'png'}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch (error) {
    alert('Could not save ' + format + '. ' + error);
  } finally {
    formatMenu.disabled = false;
    button.enable().name('Save ' + format);
  }
};

const gui = new GUI({title: 'Another Raytracer'});
if (innerWidth < 600) gui.close();

/** Puts every setting but the scene back to its default, or the scene's */
const useDefaults = () => {
  Object.assign(settings, defaults, {
    scene: settings.scene,
    quality: settings.quality,
  });
  useSceneDefaults();
  showMapSettings();
  saveSettings();
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
};

const sceneControl = gui
  .add(settings, 'scene', Object.keys(scenes))
  .name('scene (← →)')
  .onChange(() => {
    // Each scene starts with its own settings, not the last scene's
    useDefaults();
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
gui
  .add(settings, 'exposure', -4, 4, 0.05)
  .name('exposure (EV)')
  .onChange(brightnessChanged);

const pause = gui.add(view, 'paused').name('pause').listen();
const reset = gui.add({reset: home}, 'reset').name('Reset view');
const formats = /** @type {const} */ (['HDR JPG', 'HDR PNG', 'SDR PNG']);
const formatMenu = document.createElement('select');
formatMenu.setAttribute('aria-label', 'Image format');
for (const format of formats) formatMenu.add(new Option(format, format));
const format = () => formats[formatMenu.selectedIndex];
const save = gui
  .add({save: () => saveImage(format())}, 'save')
  .name('Save ' + format());
formatMenu.onchange = () => save.name('Save ' + format());
const actions = document.createElement('div');
actions.className = 'actions';
pause.domElement.before(actions);
const picker = document.createElement('label');
picker.className = 'format-picker';
picker.textContent = '▾';
picker.title = 'Image format';
picker.append(formatMenu);
actions.append(pause.domElement, reset.domElement, save.domElement, picker);

const display = gui.addFolder('Photography').close();
display
  .add(camera, 'roll', -180, 180, 0.1)
  .name('camera roll (°)')
  .onChange(cameraMoved)
  .listen().domElement.title =
  'Shift + Option/Alt-drag from bottom to top to straighten a subject. Click with those keys to level the view.';
display
  .add(settings, 'fov', 1, 120, 0.1)
  .name('field of view (°)')
  .onChange(changed);
display
  .add(settings, 'dof', 0, 0.05, 0.0001)
  .name('depth of field')
  .onChange(changed);
const lighting = gui.addFolder('Lighting').close();
const presets = ['off', 'studio', 'loft', 'dusk', 'local'];
const switchMap = () => {
  refreshEnvironment();
  showMapSettings();
  saveSettings();
};
const mapControl = lighting
  .add(settings, 'environment', presets)
  .name('HDR map')
  .onChange(switchMap)
  .listen();
const localOption = mapControl.$select.options[presets.indexOf('local')];
localOption.disabled = true;
const intensity = lighting
  .add(settings, 'environmentEV', -8, 5, 0.05)
  .name('intensity (EV)')
  .onChange(() => {
    saveSettings();
    objectsChanged();
  });
const rotation = lighting
  .add(settings, 'rotation', -180, 180, 1)
  .name('rotation (°)')
  .onChange(changed);
// The sun where the camera looks, in scenes that have one: these move
// the sun itself, which the URL keeps with the other objects' edits
const sunHeight = lighting
  .add(sunView, 'height', -30, 90, 0.1)
  .name('sun height (°)')
  .onChange(objectsEdited)
  .listen();
const sunTurn = lighting
  .add(sunView, 'turn', -180, 180, 0.1)
  .name('sun direction (°)')
  .onChange(objectsEdited)
  .listen();
const sunSize = lighting
  .add(sunView, 'diameter', 0.25, 5, 0.01)
  .name('sun diameter (°)')
  .onChange(objectsEdited)
  .listen();
const density = lighting
  .add(settings, 'fog', 0, 0.02, 0.0001)
  .onChange(changed);
const scattering = lighting
  .add(settings, 'fogForward', 0, 0.85, 0.01)
  .name('aerosol fraction')
  .onChange(changed);
const minerals = lighting
  .add(settings, 'minerals', 0, 1, 0.01)
  .name('mineral variation')
  .onChange(changed);
const translucency = lighting
  .add(settings, 'translucency', 0, 1, 0.01)
  .onChange(changed);
const showMapSettings = () => {
  density.max(scene.atmosphere ? 0.08 : 0.02).updateDisplay();
  minerals.show(!!scene.atmosphere);
  translucency.show(!!scene.atmosphere);
  scattering.show(!!scene.atmosphere);
  sunSize.show(scene.sun !== undefined);
  sunHeight.show(scene.sun !== undefined);
  sunTurn.show(scene.sun !== undefined);
  const enabled = settings.environment !== 'off';
  intensity.show(enabled);
  rotation.show(enabled);
};
showMapSettings();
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
lighting
  .add(settings, 'dispersion', 0, 5, 0.1)
  .name('glass dispersion')
  .onChange(changed);
addObjectsFolder(gui);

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
display.add(settings, 'saturation', 0, 2, 0.01).onChange(brightnessChanged);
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
  .name('Reset photography & lighting');
