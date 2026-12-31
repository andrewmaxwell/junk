import {Game, HEIGHT, NINJA, STEP, WIDTH} from './game.js';
import {
  BAR_HEIGHT,
  drawBodies,
  drawIce,
  drawNinja,
  drawParticles,
} from './drawGame.js';
import {
  drawBar,
  drawGameOver,
  drawPaused,
  drawScores,
  drawStatus,
  drawTitle,
} from './screens.js';
import {addScore, getScores} from './scores.js';
import {Sounds} from './sounds.js';
import {Ui} from './ui.js';

const MAX_NAME_LENGTH = 13;
const LONGEST_FRAME = 0.1; // seconds to catch up on after a hiccup, at most

const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const ui = new Ui(ctx);
const sounds = new Sounds();

let screen = 'title'; // or 'playing', 'paused', 'gameOver' or 'scores'
let game;
let name = '';
let rank;
let scores = [];

const goTo = (next) => () => {
  screen = next;
};

const start = () => {
  game = new Game((sound) => sounds.play(sound));
  screen = 'playing';
};

const showScores = () => {
  scores = getScores();
  screen = 'scores';
};

const endGame = () => {
  rank = addScore(name.trim() || 'Ninja', Math.floor(game.time));
  screen = 'gameOver';
};

// The game goes on behind the final score.
const update = () => {
  if (screen !== 'playing' && screen !== 'gameOver') return;
  game.aim = Math.atan2(ui.pointer.y - NINJA.y, ui.pointer.x - NINJA.x);
  game.step();
  if (screen === 'playing' && game.over) endGame();
};

const drawScreen = {
  title: () => drawTitle(ui, {name, onStart: start, onScores: showScores}),
  playing: () =>
    drawStatus(ui, {
      game,
      onPause: goTo('paused'),
      onBomb: () => game.toggleBomb(),
    }),
  paused: () =>
    drawPaused(ui, {
      soundOn: sounds.on,
      onResume: goTo('playing'),
      onRestart: start,
      onSound: () => (sounds.on = !sounds.on),
      onQuit: goTo('title'),
    }),
  gameOver: () =>
    drawGameOver(ui, {
      time: game.time,
      rank,
      onRestart: start,
      onScores: showScores,
    }),
  scores: () => drawScores(ui, {scores, onBack: goTo('title')}),
};

const draw = (ahead) => {
  const scale = (canvas.clientWidth * devicePixelRatio) / WIDTH;
  const width = Math.round(WIDTH * scale);
  if (canvas.width !== width) {
    canvas.width = width;
    canvas.height = Math.round((HEIGHT + BAR_HEIGHT) * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ui.startFrame();
  drawIce(ctx);
  if (screen === 'playing' || screen === 'gameOver') {
    drawBodies(ctx, game.bodies, ahead);
    drawParticles(ctx, game.particles, ahead);
  }
  if (screen === 'playing') drawNinja(ctx, game);
  drawBar(ui);
  drawScreen[screen]();
};

let lastTime = 0;
let owed = 0; // seconds the game is behind the clock
const loop = (now) => {
  owed += Math.min((now - lastTime) / 1000, LONGEST_FRAME);
  lastTime = now;
  for (; owed >= STEP; owed -= STEP) update();
  draw(owed / STEP);
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);

const movePointer = ({offsetX, offsetY}) => {
  const scale = WIDTH / canvas.clientWidth;
  ui.pointer = {x: offsetX * scale, y: offsetY * scale};
};

let aiming = false; // whether letting go will throw something
canvas.addEventListener('pointermove', movePointer);
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  sounds.unlock();
  movePointer(event);
  aiming = !ui.click() && screen === 'playing';
});
canvas.addEventListener('pointerup', () => {
  if (aiming && screen === 'playing') game.throw();
  aiming = false;
});

addEventListener('keydown', (event) => {
  const {key} = event;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  sounds.unlock();
  if (key === ' ') event.preventDefault(); // don't scroll
  if (screen === 'playing') {
    if (key === ' ' && !event.repeat) game.toggleBomb();
    if (key === 'Escape') screen = 'paused';
  } else if (screen === 'paused') {
    if (key === 'Escape') screen = 'playing';
  } else if (screen === 'title') {
    if (key === 'Enter') start();
    else if (key === 'Backspace') name = name.slice(0, -1);
    else if (key.length === 1 && name.length < MAX_NAME_LENGTH) name += key;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'playing') screen = 'paused';
});
