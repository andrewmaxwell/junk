const board = document.querySelector('#life-board');
const ctx = board.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const size = 12;
let cols = 0;
let rows = 0;
let cells = new Uint8Array();
let timer;
let frame;

const index = (x, y) => ((y + rows) % rows) * cols + (x + cols) % cols;
// Prefer an edge-sharing neighbor before a diagonal one.
const offsets = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]];

function square(x, y, scale = 1) {
  const side = 0.8 * scale;
  ctx.fillRect(x + (1 - side) / 2, y + (1 - side) / 2, side, side);
}

function draw(steady = cells, moves = [], t = 1) {
  ctx.clearRect(0, 0, cols, rows);
  ctx.fillStyle = '#c4da85';
  steady.forEach((alive, i) => {
    if (alive) square(i % cols, Math.floor(i / cols));
  });
  for (const {x, y, dx, dy, birth} of moves) {
    const scale = birth ? t : 1 - t;
    const px = x + dx * (1 - scale);
    const py = y + dy * (1 - scale);
    square(px, py, scale);
    // Mirror a crossing bud onto the opposite edge of the toroidal board.
    const wrapX = px < 0 ? cols : px > cols - 1 ? -cols : 0;
    const wrapY = py < 0 ? rows : py > rows - 1 ? -rows : 0;
    if (wrapX) square(px + wrapX, py, scale);
    if (wrapY) square(px, py + wrapY, scale);
    if (wrapX && wrapY) square(px + wrapX, py + wrapY, scale);
  }
}

function resize() {
  cancelAnimationFrame(frame);
  const rect = board.getBoundingClientRect();
  const width = Math.max(7, Math.round(rect.width / size));
  const height = Math.max(3, Math.round(rect.height / size));
  const next = new Uint8Array(width * height);
  // Keep patterns anchored relative to the seed when the masthead reflows.
  const shiftX = Math.floor(width * 0.74) - Math.floor(cols * 0.74);
  const shiftY = Math.floor(height / 2) - Math.floor(rows / 2);
  cells.forEach((alive, i) => {
    const x = i % cols + shiftX;
    const y = Math.floor(i / cols) + shiftY;
    if (x >= 0 && x < width && y >= 0 && y < height) next[y * width + x] = alive;
  });
  cols = width;
  rows = height;
  cells = next;
  board.width = Math.max(1, Math.round(rect.width * devicePixelRatio));
  board.height = Math.max(1, Math.round(rect.height * devicePixelRatio));
  ctx.setTransform(board.width / cols, 0, 0, board.height / rows, 0, 0);
  board.style.backgroundSize = `${rect.width / cols}px ${rect.height / rows}px`;
  draw();
}

function tick() {
  cancelAnimationFrame(frame);
  const previous = cells.slice();
  const steady = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const x = i % cols;
    const y = Math.floor(i / cols);
    let neighbors = 0;
    for (const [dx, dy] of offsets) neighbors += previous[index(x + dx, y + dy)];
    cells[i] = neighbors === 3 || (neighbors === 2 && previous[i]);
    steady[i] = previous[i] && cells[i];
  }
  if (reducedMotion.matches) {
    draw();
  } else {
    const moves = [];
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === previous[i]) continue;
      const x = i % cols;
      const y = Math.floor(i / cols);
      const birth = Boolean(cells[i]);
      const neighbors = birth ? previous : cells;
      const adjacent = ([dx, dy]) => index(x + dx, y + dy);
      const [dx, dy] = offsets.find(d => steady[adjacent(d)]) ??
        offsets.find(d => neighbors[adjacent(d)]) ?? [0, 0];
      moves.push({x, y, dx, dy, birth});
    }
    const start = performance.now();
    function animate(now) {
      const t = Math.min(1, Math.max(0, (now - start) / 250));
      draw(steady, moves, t * t * (3 - 2 * t));
      if (t < 1) frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
  }
  timer = setTimeout(tick, 320);
}

board.onclick = (event) => {
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  const rect = board.getBoundingClientRect();
  const x = Math.floor((event.clientX - rect.left) * cols / rect.width);
  const y = Math.floor((event.clientY - rect.top) * rows / rect.height);
  cells[index(x, y)] ^= 1;
  draw();
  timer = setTimeout(tick, 1000);
};

resize();
const acorn = ['.O.....', '...O...', 'OO..OOO'];
const left = Math.floor(cols * 0.74) - 3;
const top = Math.floor(rows / 2) - 1;
acorn.forEach((row, y) => {
  for (let x = 0; x < row.length; x++) {
    if (row[x] === 'O') cells[index(left + x, top + y)] = 1;
  }
});
draw();
new ResizeObserver(resize).observe(board);
if (!reducedMotion.matches) timer = setTimeout(tick, 1000);
