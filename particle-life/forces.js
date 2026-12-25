// Draws the pushes inside a creature on top of it, and says in words what they
// do.

import {mostLopsided} from './creature.js';
import {css} from './palette.js';

const canvas = document.querySelector('#forces');
const ctx = canvas.getContext('2d');

const arrow = (x, y, dx, dy, color, width) => {
  const length = Math.hypot(dx, dy);
  if (length < 3) return;
  const head = Math.min(length * 0.6, width * 3.2);
  const ux = dx / length;
  const uy = dy / length;
  const neck = [x + ux * (length - head), y + uy * (length - head)];
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(...neck);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + dx, y + dy);
  ctx.lineTo(neck[0] - uy * head * 0.55, neck[1] + ux * head * 0.55);
  ctx.lineTo(neck[0] + uy * head * 0.55, neck[1] - ux * head * 0.55);
  ctx.fill();
};

export const resizeForces = (width, height, ratio) => {
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
};

export const clearForces = () =>
  ctx.clearRect(0, 0, canvas.width, canvas.height);

/**
 * x, y: where the creature's middle is on the screen; scale: pixels per
 * radius. An arrow's length is the push per particle of the whole creature, so
 * the colored ones add up to the white one.
 */
export const drawForces = (forces, colors, x, y, scale) => {
  clearForces();
  // a dark edge, to stand out against bright creatures
  ctx.shadowColor = 'black';
  ctx.shadowBlur = 6;
  const pushes = [forces.leftover, ...forces.colors.map((c) => c.push)];
  const longest = Math.max(...pushes.map((push) => Math.hypot(...push)));
  // more than 150 pixels would run off a phone
  const long = Math.min((1.4 * scale) / forces.count, 150 / longest);
  const shown = (push) => push.map((f) => f * long);
  for (const c of forces.colors) {
    arrow(
      x + (c.x - forces.x) * scale,
      y + (c.y - forces.y) * scale,
      ...shown(c.push),
      css(colors[c.color]),
      4,
    );
  }
  // the white one starts at the creature's edge, clear of the others
  const [dx, dy] = shown(forces.leftover);
  const out = (forces.size * scale * 1.5) / Math.max(1e-6, Math.hypot(dx, dy));
  arrow(x + dx * out, y + dy * out, dx, dy, 'white', 7);
};

// `after` stays on the same line as the dot
const dot = (rgb, after = '') =>
  `<span class="dot"><i style="background:${css(rgb)}" role="img" aria-label="this color"></i>${after}</span>`;

// the least push per particle that makes a creature visibly go somewhere,
// about half a radius a second
const enough = 0.4;

/** What the forces do, as HTML. */
export const describeForces = (forces, law, numColors, colors, thirdLaw) => {
  if (thirdLaw) {
    return 'Every pull is matched by an equal pull back, so there’s no push left over, and it can’t swim.';
  }
  const push = Math.hypot(...forces.leftover) / forces.count;
  const pair = mostLopsided(forces, law, numColors);
  if (!pair || push < enough) {
    return 'The pushes inside it nearly cancel out, so it mostly stays put.';
  }
  const [c, d] = pair;
  const there = law.a[c * numColors + d];
  const back = law.a[d * numColors + c];
  const one = (after) => dot(colors[c], after);
  const other = (after) => dot(colors[d], after);
  const why =
    there > 0 && back < 0
      ? `${one()} chases ${other(',')} but ${other()} runs from ${one('.')}`
      : there > 0
        ? `${one()} pulls toward ${other()} harder than ${other()} pulls back.`
        : `${other()} backs away from ${one()} harder than ${one()} backs away from it.`;
  return `${why} The white arrow is the push left over, and that’s what swims.`;
};
