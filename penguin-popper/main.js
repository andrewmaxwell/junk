import {Game, HEIGHT, NINJA, STEP, WIDTH} from './game.js';
import {
  BAR_HEIGHT,
  drawBodies,
  drawDanger,
  drawIce,
  drawNinja,
  drawParticles,
} from './drawGame.js';
import {
  drawBar,
  drawGameOver,
  drawMisses,
  drawPaused,
  drawScores,
  drawStatus,
  drawTitle,
  formatTime,
} from './screens.js';
import {goFullScreen} from './fullScreen.js';
import {getBoards, getPersonalBest, startTiming} from './scores.js';
import {share} from './share.js';
import {Sounds} from './sounds.js';
import {load, save} from './storage.js';
import {TOUCH, Ui} from './ui.js';

const MAX_NAME_LENGTH = 13;
const LONGEST_FRAME = 0.1; // seconds to catch up on after a hiccup, at most
const GAME_OVER_PAUSE = 500; // ms before the buttons show, since you're probably still clicking

const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const ui = new Ui(ctx);
const sounds = new Sounds();
sounds.on = load('sound', true) !== false;

let screen = 'title'; // or 'playing', 'paused', 'gameOver' or 'scores'
let game;
let reportScore; // tells the leader boards how this game ended
let name = String(load('name', '')).slice(0, MAX_NAME_LENGTH);
let lastScore; // from the latest game to end, with its ranks once they're known
let endedAt;
let boards; // undefined while they load
let shareLabel;

const goTo = (next) => () => {
  screen = next;
};

// Phones only allow some things once the finger lifts.
const onRelease = (action) =>
  addEventListener('pointerup', action, {once: true});

const start = () => {
  onRelease(goFullScreen);
  game = new Game((sound) => sounds.play(sound));
  reportScore = startTiming();
  screen = 'playing';
};

const showScores = async () => {
  screen = 'scores';
  boards = undefined;
  boards = await getBoards();
};

const endGame = async () => {
  screen = 'gameOver';
  endedAt = performance.now();
  shareLabel = 'Share';
  const {popped, biggestChain, accuracy} = game;
  const seconds = Math.floor(game.time);
  const score = {
    name: name.trim() || 'Ninja',
    seconds,
    best: getPersonalBest(), // before this game
    popped,
    biggestChain,
    accuracy,
  };
  lastScore = score;
  Object.assign(score, await reportScore(score.name, seconds));
};

const resume = () => {
  onRelease(goFullScreen);
  screen = 'playing';
};

const shareScore = () => {
  const time = formatTime(lastScore.seconds);
  onRelease(async () => {
    const text = `I survived ${time} in Penguin Popper! Can you last longer?`;
    shareLabel = (await share(text)) ?? shareLabel;
  });
};

const rename = (newName) => {
  name = newName.slice(0, MAX_NAME_LENGTH);
  save('name', name);
};

const askName = () => {
  const answer = prompt('Your name:', name);
  if (answer !== null) rename(answer);
};

const toggleSound = () => {
  sounds.on = !sounds.on;
  save('sound', sounds.on);
};

// The game goes on behind the final score.
const update = () => {
  if (screen !== 'playing' && screen !== 'gameOver') return;
  game.aim = Math.atan2(ui.pointer.y - NINJA.y, ui.pointer.x - NINJA.x);
  game.step();
  if (screen === 'playing' && game.over) endGame();
};

const drawScreen = {
  title: () =>
    drawTitle(ui, {
      name,
      onName: TOUCH ? askName : null,
      onStart: start,
      onScores: showScores,
    }),
  playing: () =>
    drawStatus(ui, {
      game,
      onPause: goTo('paused'),
      onBomb: () => game.toggleBomb(),
    }),
  paused: () =>
    drawPaused(ui, {
      soundOn: sounds.on,
      onResume: resume,
      onRestart: start,
      onSound: toggleSound,
      onQuit: goTo('title'),
    }),
  gameOver: () =>
    drawGameOver(ui, {
      score: lastScore,
      showButtons: performance.now() > endedAt + GAME_OVER_PAUSE,
      shareLabel,
      onRestart: start,
      onScores: showScores,
      onShare: shareScore,
    }),
  scores: () => drawScores(ui, {boards, lastScore, onBack: goTo('title')}),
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
  if (screen === 'playing') drawDanger(ctx, game.health);
  if (screen === 'playing' || screen === 'gameOver') {
    drawBodies(ctx, game.bodies, ahead);
    drawParticles(ctx, game.particles, ahead);
  }
  if (screen === 'playing') {
    drawNinja(ctx, game);
    drawMisses(ui, game);
  }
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
  sounds.unlock(); // for touchscreens, where touching down isn't enough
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
    else if (key === 'Backspace') rename(name.slice(0, -1));
    else if (key.length === 1) rename(name + key);
  }
});

const pause = () => {
  if (screen === 'playing') screen = 'paused';
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) pause();
});
