// Everything drawn over the ice: the menus, the leader boards and the status bar. Each of these
// gets the Ui to draw with, what to show, and what its buttons do.
import {HEIGHT, RADIUS, WIDTH} from './game.js';
import {bomb1, drawShape} from './art.js';
import {BAR_HEIGHT, COLORS, SHADOW} from './drawGame.js';
import {DARK_BLUE} from './ui.js';

const CENTER = WIDTH / 2;

const logo = new Image();
logo.src = new URL('logo.png', import.meta.url);

const formatTime = (seconds) => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const formatAge = (date) => {
  const seconds = (Date.now() - date) / 1000;
  const [unit, length] = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ].find(([, length]) => seconds >= length) ?? ['second', 1];
  const count = Math.floor(seconds / length);
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
};

// Draws the logo and instructions. Returns where to put what goes under them.
const drawIntro = (ui) => {
  if (logo.complete && logo.naturalWidth)
    ui.ctx.drawImage(logo, CENTER - logo.width / 2, 35);
  ui.setFont(24);
  return ui.paragraph(
    'How long can you survive? Defend yourself from the onslaught of penguins by hitting them with like-colored ninja stars. Press the space bar for bombs!',
    CENTER,
    HEIGHT / 2 + 50,
    400,
    DARK_BLUE,
  );
};

export const drawTitle = (ui, {name, onStart, onScores}) => {
  const y = drawIntro(ui) + 15;
  const label = `Your name: ${name}`;
  const left = WIDTH / 4;
  const right = (WIDTH * 3) / 4;
  ui.text(label, left, y, DARK_BLUE);
  const cursorOn = Math.floor(performance.now() / 500) % 2 === 0;
  if (cursorOn)
    ui.ctx.fillRect(left + ui.width(label) + 2, y - 22, 2, ui.lineHeight());
  ui.button('Start!', right - ui.width('Start!'), y, onStart);
  ui.centeredButton(
    'View the leader boards!',
    CENTER,
    y + ui.lineHeight() + 15,
    onScores,
  );
};

export const drawPaused = (
  ui,
  {soundOn, onResume, onRestart, onSound, onQuit},
) => {
  let y = drawIntro(ui);
  for (const [text, onClick] of [
    ['resume', onResume],
    ['restart', onRestart],
    [soundOn ? 'sound off' : 'sound on', onSound],
    ['quit', onQuit],
  ]) {
    ui.centeredButton(text, CENTER, y, onClick);
    y += ui.lineHeight() + 1;
  }
};

export const drawGameOver = (ui, {time, rank, onRestart, onScores}) => {
  ui.ctx.fillStyle = SHADOW;
  ui.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ui.setFont(42);
  const y = HEIGHT / 3;
  ui.centered("You've been trampled. You dead.", CENTER, y, 'white');
  ui.centered(
    `Final Time: ${formatTime(time)}   Rank: ${rank}`,
    CENTER,
    y + ui.lineHeight() + 5,
    'white',
  );
  ui.centeredButton('Try Again', CENTER, 2 * y, onRestart);
  ui.centeredButton('Leader Boards', CENTER, 2 * y + 60, onScores);
};

// Two columns of fifteen.
export const drawScores = (ui, {scores, onBack}) => {
  const rows = 15;
  const top = 75;
  const spacing = (HEIGHT - 2 * top) / rows;
  ui.setFont(42);
  ui.centered('Leader Boards', CENTER, 5 + ui.lineHeight(), DARK_BLUE);
  ui.setFont(18);
  if (!scores.length)
    ui.centered('Nobody has been trampled yet.', CENTER, HEIGHT / 2, DARK_BLUE);
  scores.slice(0, 2 * rows).forEach(({name, seconds, date}, i) => {
    const x = i < rows ? 30 : CENTER;
    const y = top + spacing * (1 + (i % rows));
    ui.text(formatTime(seconds), x, y, DARK_BLUE);
    ui.text(name, x + 80, y, DARK_BLUE, 115);
    ui.text(formatAge(date), x + 205, y, DARK_BLUE);
  });
  ui.setFont(24);
  ui.centeredButton('back', CENTER, HEIGHT - 10, onBack);
};

export const drawBar = ({ctx}) => {
  ctx.fillStyle = SHADOW;
  ctx.fillRect(0, HEIGHT, WIDTH, BAR_HEIGHT);
};

export const drawStatus = (ui, {game, onPause, onBomb}) => {
  const {ctx} = ui;
  const bottom = HEIGHT + BAR_HEIGHT;
  const baseline = bottom - 3;
  ui.setFont(18);

  let x = 5;
  ui.button('pause', x, bottom - 5, onPause);
  x += ui.width('pause') + 15;
  ui.text('HEALTH', x, baseline, COLORS[1]);
  x += ui.width('HEALTH') + 5;
  const health = Math.max(0, Math.ceil(game.health));
  for (let i = 0; i < health; i++, x += 4)
    ctx.fillRect(x, HEIGHT + 2, 2, BAR_HEIGHT - 4);
  ui.text(`${health}%`, x + 3, baseline, COLORS[1]);

  const time = `Time: ${formatTime(game.time)}`;
  const bombs = `x${game.bombs}`;
  x = WIDTH - ui.width(time) - 15;
  ui.text(time, x, baseline, 'white');
  x -= ui.width(bombs) + 15;
  ui.text(bombs, x, baseline, 'white');
  // a new bomb starts out huge at the top of the screen and falls into place
  const {bombDrop} = game;
  drawShape(
    ctx,
    bomb1,
    x - 15,
    HEIGHT + BAR_HEIGHT / 2 - 2 * bombDrop * HEIGHT,
    0.8 * BAR_HEIGHT * (1 + RADIUS * bombDrop),
    Math.PI / 4,
  );
  // for playing without a space bar
  ui.clickable(
    {x: x - 30, y: HEIGHT - 10, width: ui.width(bombs) + 35, height: 30},
    onBomb,
  );
};
