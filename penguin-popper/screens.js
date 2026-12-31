// Everything drawn over the ice: the menus, the leader boards and the status bar. Each of these
// gets the Ui to draw with, what to show, and what its buttons do.
import {HEIGHT, MISS_PENALTY, RADIUS, WIDTH} from './game.js';
import {bomb1, drawShape} from './art.js';
import {BAR_HEIGHT, COLORS, SHADOW} from './drawGame.js';
import {DARK_BLUE, ORANGE, TOUCH} from './ui.js';

const CENTER = WIDTH / 2;

const logo = new Image();
logo.src = new URL('logo.png', import.meta.url);

export const formatTime = (seconds) => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const formatAge = (date) => {
  const seconds = (Date.now() - date) / 1000;
  const [unit, length] = [
    ['year', 365.25 * 86400],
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
    `How long can you survive? Defend yourself from the onslaught of penguins by hitting them with like-colored ninja stars. ${TOUCH ? 'Tap the bomb below' : 'Press the space bar'} for bombs!`,
    CENTER,
    HEIGHT / 2 + 50,
    400,
    DARK_BLUE,
  );
};

// onName is only there for people who can't just type.
export const drawTitle = (ui, {name, onName, onStart, onScores}) => {
  const y = drawIntro(ui) + 15;
  const label = `Your name: ${name || (onName ? 'tap here' : '')}`;
  const left = WIDTH / 4;
  const right = (WIDTH * 3) / 4;
  ui.text(label, left, y, DARK_BLUE);
  const top = y - 22;
  const height = ui.lineHeight();
  const cursorOn = Math.floor(performance.now() / 500) % 2 === 0;
  if (onName)
    ui.clickable({x: left, y: top, width: ui.width(label), height}, onName);
  else if (cursorOn)
    ui.ctx.fillRect(left + ui.width(label) + 2, top, 2, height);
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

// Without an id, the score never got to the server, so the rank is only among this browser's own.
const rankLabel = ({id, rank}) => {
  if (!rank) return 'Rank: ...';
  return id ? `Rank: ${rank}` : `Rank here: ${rank}`;
};

const describeBest = ({seconds, best}) => {
  if (best === undefined) return 'Now you have a time to beat!';
  return seconds > best
    ? `New personal best! It was ${formatTime(best)}.`
    : `Your best: ${formatTime(best)}`;
};

const describeGame = ({popped, biggestChain, accuracy}) =>
  [
    `Penguins popped: ${popped}`,
    `Biggest chain: ${biggestChain}`,
    `Accuracy: ${isNaN(accuracy) ? '-' : `${Math.round(accuracy * 100)}%`}`,
  ].join('     ');

export const drawGameOver = (
  ui,
  {score, showButtons, shareLabel, onRestart, onScores, onShare},
) => {
  ui.ctx.fillStyle = SHADOW;
  ui.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ui.setFont(42);
  const y = HEIGHT / 3;
  ui.centered("You've been trampled. You dead.", CENTER, y, 'white');
  ui.centered(
    `Final Time: ${formatTime(score.seconds)}   ${rankLabel(score)}`,
    CENTER,
    y + ui.lineHeight() + 5,
    'white',
  );
  ui.setFont(24);
  const smallY = y + 103;
  ui.centered(describeBest(score), CENTER, smallY, 'white');
  ui.centered(
    describeGame(score),
    CENTER,
    smallY + ui.lineHeight() + 5,
    'white',
  );
  if (!showButtons) return;
  ui.setFont(42);
  const buttonY = 2 * y + 20;
  ui.centeredButton('Try Again', CENTER, buttonY, onRestart);
  ui.centeredButton('Leader Boards', CENTER, buttonY + 60, onScores);
  ui.centeredButton(shareLabel, CENTER, buttonY + 120, onShare);
};

const ROWS = 15; // on each board
const BOARD_TOP = 100;
const ROW_HEIGHT = 27;

// only scores from the server have ids
const isSame = (a, b) => !!b && (a.id ? a.id === b.id : a.date === b.date);

const drawScore = (ui, {name, seconds, date}, x, y, highlighted) => {
  if (highlighted) {
    ui.ctx.fillStyle = ORANGE;
    ui.ctx.fillRect(x - 10, y - 19, CENTER - 40, ROW_HEIGHT);
  }
  ui.text(formatTime(seconds), x, y, DARK_BLUE);
  ui.text(name, x + 80, y, DARK_BLUE, 115);
  ui.text(formatAge(date), x + 205, y, DARK_BLUE);
};

// Boards go side by side. Your last score is highlighted, and goes underneath any board it's too low
// for.
export const drawScores = (ui, {boards, lastScore, onBack}) => {
  const rowY = (row) => BOARD_TOP + ROW_HEIGHT * row;
  ui.setFont(42);
  ui.centered('Leader Boards', CENTER, 5 + ui.lineHeight(), DARK_BLUE);
  ui.setFont(18);
  if (!boards) ui.centered('Loading...', CENTER, HEIGHT / 2, DARK_BLUE);
  boards?.forEach(({title, scores, rank}, column) => {
    const x = column ? CENTER : 30;
    const shown = scores.slice(0, ROWS);
    ui.text(title, x, rowY(0), DARK_BLUE);
    if (!shown.length)
      ui.text('Nobody has been trampled yet.', x, rowY(1), DARK_BLUE);
    shown.forEach((score, i) =>
      drawScore(ui, score, x, rowY(i + 1), isSame(score, lastScore)),
    );
    const lastRank = lastScore?.[rank];
    if (lastRank && !shown.some((score) => isSame(score, lastScore)))
      drawScore(
        ui,
        {...lastScore, name: `${lastScore.name} (#${lastRank})`},
        x,
        rowY(ROWS + 1),
        true,
      );
  });
  ui.setFont(24);
  ui.centeredButton('back', CENTER, HEIGHT - 10, onBack);
};

export const drawBar = ({ctx}) => {
  ctx.fillStyle = SHADOW;
  ctx.fillRect(0, HEIGHT, WIDTH, BAR_HEIGHT);
};

const MISS_SHOWN = 1.5; // seconds

// Says what missing just cost, where the star gave up.
export const drawMisses = (ui, {misses, time}) => {
  ui.setFont(24);
  for (const miss of misses) {
    const age = (time - miss.time) / MISS_SHOWN;
    if (age > 1) continue;
    ui.ctx.globalAlpha = Math.min(1, 2 - 2 * age);
    const y = Math.min(HEIGHT - 10, Math.max(60, miss.y)) - 25 * age;
    ui.outlined(`+${MISS_PENALTY} penguins!`, miss.x, y, WIDTH);
  }
  ui.ctx.globalAlpha = 1;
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
