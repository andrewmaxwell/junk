/*
The grid that shows a law. Row = the color that reacts, column = the color it
reacts to. Green pulls, red pushes away, and the size of the square is how far
it reaches. Click or tap to pull more, right-click, shift-click or long-press to
push more, scroll to change the reach. Tap a color along the top to paint with
it.
*/

import {css} from './palette.js';

const size = 220;

/**
 * getLaw() and getColors() return what to show, and describe(attraction, reach)
 * puts a square into words. onChange gets the changed law,
 * onPick the color to paint with.
 */
export const makeMatrix = ({
  params,
  getLaw,
  getColors,
  describe,
  onChange,
  onPick,
}) => {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = canvas.height = size * devicePixelRatio;
  canvas.style.cssText = `width:${size}px; height:${size}px; display:block; margin:6px auto; cursor:pointer; touch-action:none; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none`;

  const cellSize = () => size / (params.numColors + 1);

  const draw = () => {
    const {a, r} = getLaw();
    const colors = getColors();
    const n = params.numColors;
    const s = cellSize();
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, size, size);
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = css(colors[i]);
      ctx.fillRect(0, (i + 1) * s + 1, s - 2, s - 2);
      ctx.fillRect((i + 1) * s + 1, 0, s - 2, s - 2);
      for (let j = 0; j < n; j++) {
        const pull = a[i * n + j];
        const x = (j + 1) * s + 1;
        const y = (i + 1) * s + 1;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.fillRect(x, y, s - 2, s - 2);
        ctx.fillStyle =
          pull > 0
            ? `rgba(80, 220, 120, ${pull})`
            : `rgba(240, 80, 80, ${-pull})`;
        const side = (s - 2) * r[i * n + j];
        const inset = (s - 2 - side) / 2;
        ctx.fillRect(x + inset, y + inset, side, side);
      }
    }
    // underline the paint color
    ctx.fillStyle = 'white';
    ctx.fillRect((params.paintColor + 1) * s + 1, s - 3, s - 2, 2);
  };

  const cellAt = (e) => {
    const s = cellSize();
    const i = Math.floor(e.offsetY / s) - 1;
    const j = Math.floor(e.offsetX / s) - 1;
    const n = params.numColors;
    return i >= 0 && j >= 0 && i < n && j < n ? i * n + j : -1;
  };

  const showValue = (e) => {
    const k = cellAt(e);
    const {a, r} = getLaw();
    canvas.title = k < 0 ? '' : describe(a[k], r[k]);
  };

  /** Adds to one number of the law, 'a' or 'r', keeping it above `min`. */
  const nudge = (e, key, amount, min) => {
    const k = cellAt(e);
    if (k < 0) return;
    const law = getLaw();
    onChange({
      ...law,
      [key]: law[key].map((v, i) =>
        i === k ? Math.max(min, Math.min(1, v + amount)) : v,
      ),
    });
    draw();
    showValue(e);
  };

  // a press is a tap until it's held long enough to be a long-press
  let press = null;
  canvas.addEventListener('pointerdown', (e) => {
    const s = cellSize();
    const j = Math.floor(e.offsetX / s) - 1;
    if (e.offsetY < s && j >= 0 && j < params.numColors) {
      onPick(j);
      draw();
      return;
    }
    if (e.button === 2 || e.shiftKey) {
      nudge(e, 'a', -0.25, -1);
      return;
    }
    const timer = setTimeout(() => {
      nudge(e, 'a', -0.25, -1);
      press = null;
    }, 450);
    press = {timer, e};
  });
  canvas.addEventListener('pointerup', () => {
    if (!press) return;
    clearTimeout(press.timer);
    nudge(press.e, 'a', 0.25, -1);
    press = null;
  });
  canvas.addEventListener('pointercancel', () => {
    clearTimeout(press?.timer);
    press = null;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      nudge(e, 'r', e.deltaY < 0 ? 0.05 : -0.05, 0.1);
    },
    {passive: false},
  );
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointermove', showValue);

  return {canvas, draw};
};
