// Draws the ice and everything on it.
import {
  HAND_DISTANCE,
  HEIGHT,
  MAX_HEALTH,
  NINJA,
  RADIUS,
  STEP,
  WIDTH,
} from './game.js';
import * as art from './art.js';
import {ORANGE} from './ui.js';

export const BAR_HEIGHT = 20; // the status bar, below the ice
export const SHADOW = 'rgba(0, 0, 0, 0.75)';
export const COLORS = ['#404040', '#8085ff', '#ffffff', '#ff80cc'];

const {drawShape} = art;

// the fuse sparkles
const bombShape = () =>
  Math.floor(performance.now() / 100) % 2 ? art.bomb2 : art.bomb1;

export const drawIce = (ctx) => {
  ctx.fillStyle = '#cce0ff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT + BAR_HEIGHT);
  drawShape(ctx, art.surface, 0, HEIGHT - BAR_HEIGHT, HEIGHT / 2);
  drawShape(ctx, art.surface, WIDTH, BAR_HEIGHT, HEIGHT / 2, Math.PI);
};

// Reddens the edges of the ice once half the health is gone. It goes under the penguins, because a
// white one tinted red would look like a pink one.
export const drawDanger = (ctx, health) => {
  const danger = 1 - Math.max(0, health) / (MAX_HEALTH / 2);
  if (danger <= 0) return;
  const pulse = 0.85 + 0.15 * Math.sin(performance.now() / 200);
  const {x, y} = NINJA;
  const gradient = ctx.createRadialGradient(x, y, HEIGHT / 4, x, y, WIDTH / 2);
  gradient.addColorStop(0, 'rgba(255, 0, 0, 0)');
  gradient.addColorStop(1, `rgba(255, 0, 0, ${(0.15 + 0.3 * danger) * pulse})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
};

// `ahead` is how far the screen is past the last step, from 0 to 1. Things are drawn that far
// between where they were before the step and where they are now, for smooth motion on any screen.
export const drawBodies = (ctx, bodies, ahead) => {
  for (const {type, color, previous, ...body} of bodies) {
    const [x, y, angle] = ['x', 'y', 'angle'].map(
      (key) => previous[key] + (body[key] - previous[key]) * ahead,
    );
    if (type === 'star')
      drawShape(ctx, art.star, x, y, 2 * RADIUS, angle, COLORS[color]);
    else if (type === 'bomb') drawShape(ctx, bombShape(), x, y, RADIUS, angle);
    // penguins lean from the feet, not the middle
    else
      drawShape(
        ctx,
        art.penguin,
        x,
        y + 0.4 * RADIUS,
        2 * RADIUS,
        angle,
        COLORS[color],
      );
  }
};

export const drawParticles = (ctx, particles, ahead) => {
  const circle = (x, y, radius, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
  };
  for (const {color, vx, vy, radius, ...particle} of particles) {
    const x = particle.x - vx * STEP * (1 - ahead);
    const y = particle.y - vy * STEP * (1 - ahead);
    circle(x + 1, y + 2, radius, SHADOW);
    circle(x, y, radius, color === 'bomb' ? ORANGE : COLORS[color]);
  }
};

export const drawNinja = (ctx, {aim, armAngle, bombReady, starColor}) => {
  const {x, y} = NINJA;
  const angle = aim + armAngle;
  const handX = x - HAND_DISTANCE * Math.cos(angle);
  const handY = y - HAND_DISTANCE * Math.sin(angle);
  drawShape(ctx, art.ninja, x, y, 3 * RADIUS);
  drawShape(ctx, art.arm, x, y, 3 * RADIUS, angle + Math.PI);
  if (bombReady) drawShape(ctx, bombShape(), handX, handY, RADIUS, angle);
  else
    drawShape(
      ctx,
      art.star,
      handX,
      handY,
      2 * RADIUS,
      angle,
      COLORS[starColor],
    );
};
