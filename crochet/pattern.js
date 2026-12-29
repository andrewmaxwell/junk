// The Windfall Scarf: the chart, and everything that follows from it.
// Inset mosaic crochet: every chart line is a pair of rows (right side, then
// wrong side) in one color. A cell in the line's own color is worked. A cell
// in the other color is skipped with a chain, and the next line, which is the
// other color, drops a long stitch (mdc) down in front of the chain to fill it.

// Right half of one leaf, stem at the first line, tip at the last. The first
// character is the center stitch and the last is the edge. '#' shows the leaf
// color and '.' shows cream. Even lines are worked in the leaf color, odd in cream.
const halfLeaf = `
#...#...#...#...#.#
#..................
#.#...#...#...#...#
#..................
#...#...#...#...#.#
#..................
####.##...#...#...#
.###.#.............
.#####.######...#.#
...###...###.......
.#.#####.######...#
.#...###...##......
.###.#####.##...#.#
.###...###.........
.#####.####...#...#
...###.............
.#.######...#...#.#
.#...##............
.###.##...#...#...#
.##................
###.#...#...#...#.#
#..................
#.#...#...#...#...#
...................`
  .trim()
  .split('\n');

const leaf = halfLeaf.map((h) => [...h.slice(1)].reverse().join('') + h);

export const WIDTH = leaf[0].length;
export const PAIRS_PER_LEAF = leaf.length;

// Stitches and rows per inch, the gauge the pattern asks for.
export const GAUGE = {stitches: 17 / 4, rows: 20 / 4};

export const leafColors = ['rust', 'mustard', 'olive'];

// The fringe at one end, the same from either side.
const halfFringe = Array.from({length: 10}, (_, i) => leafColors[i % 3]);
export const fringe = [...halfFringe, 'mustard', ...halfFringe.toReversed()];

// The whole scarf from the first row to the last. The first three leaves grow
// tip first and the last three stem first, so the leaves point down at both
// ends when it's worn. The two olive stems join in the middle.
const line = (cells, color, leafColor, section) => ({
  cells: [...cells].map((c) => c === '#'),
  color,
  leafColor,
  section,
});
const tipFirst = (color, section) =>
  leaf
    .map((cells, i) => line(cells, i % 2 ? 'cream' : color, color, section))
    .reverse();
const stemFirst = (color, section) =>
  leaf.map((cells, i) => line(cells, i % 2 ? 'cream' : color, color, section));

export const chart = [
  ...leafColors.flatMap((c, i) => tipFirst(c, i + 1)),
  line(leaf[1], 'cream', 'olive', 'middle'),
  ...[...leafColors].reverse().flatMap((c, i) => stemFirst(c, i + 4)),
];

// What to do in each stitch of a chart line's right-side row.
const isSkipped = (i, x) => chart[i].cells[x] === (chart[i].color === 'cream');
export const stitches = chart.map((_, i) =>
  Array.from({length: WIDTH}, (_, x) => {
    if (isSkipped(i, x)) return 'ch';
    return i > 0 && isSkipped(i - 1, x) ? 'mdc' : 'sc';
  }),
);

// ['sc','sc','ch'] -> ['sc 2', 'ch 1, sk 1']
const toRuns = (row) => {
  const runs = [];
  for (const type of row) {
    const last = runs[runs.length - 1];
    if (last?.type === type) last.n++;
    else runs.push({type, n: 1});
  }
  return runs.map(({type, n}) =>
    type === 'ch' ? `ch ${n}, sk ${n}` : `${type} ${n}`,
  );
};

// The shortest way to write a list of runs using (…) N times.
const shorten = (runs) => {
  const best = [{cost: 0, parts: []}];
  for (let end = 1; end <= runs.length; end++) {
    const options = [];
    for (let start = 0; start < end; start++) {
      const len = end - start;
      for (let size = 1; size <= len; size++) {
        if (len % size) continue;
        const block = runs.slice(start, start + size);
        const times = len / size;
        if (times === 1 && size > 1) continue;
        if (!runs.slice(start, end).every((r, i) => r === block[i % size]))
          continue;
        const text =
          times === 1
            ? block[0]
            : `(${block.join(', ')}) ${times === 2 ? 'twice' : `${times} times`}`;
        options.push({
          cost: best[start].cost + text.length + 2,
          parts: [...best[start].parts, text],
        });
      }
    }
    best[end] = options.reduce((a, b) => (b.cost < a.cost ? b : a));
  }
  return best[runs.length].parts.join(', ');
};

// A row in words, as [up to the center, the center stitch, after it], so it's
// easy to keep your place. A row of plain sc is a single part.
export const CENTER = (WIDTH + 1) / 2;
export const rowParts = (row) => {
  if (row.every((s) => s === 'sc')) return [`sc in all ${WIDTH} sts`];
  const parts = [
    row.slice(0, CENTER - 1),
    row.slice(CENTER - 1, CENTER),
    row.slice(CENTER),
  ];
  // a chain can't be split between two parts
  if (row[CENTER - 1] === 'ch' && row[CENTER] === 'ch')
    throw new Error('a chain crosses the center');
  return parts.map((part) => shorten(toRuns(part)));
};
export const rowText = (row) => rowParts(row).join(', ');

// The wider scarf on the size page. The background repeats every 4 stitches, so
// one more repeat goes in near each edge, 4 stitches before the last one.
export const WIDER = WIDTH + 8;
const widen = (row) => {
  const half = row.slice(CENTER - 1);
  const wide = [...half.slice(0, -1), ...half.slice(-5)];
  return [...wide.slice(1).reverse(), ...wide];
};
export const widerCells = chart.map(({cells}) => widen(cells));
