// Crochets the scarf from the written instructions, not the chart, the way a
// person would: it reads each row's words, keeps track of what's on the hook
// side of the fabric, and refuses anything that can't be done. Then it compares
// the colors that would show with the chart.
import {chart, stitches, rowText, WIDTH, PAIRS_PER_LEAF} from './pattern.js';

const parseRow = (text) => {
  if (text === `sc in all ${WIDTH} sts`) return Array(WIDTH).fill('sc');
  const expanded = text.replace(
    /\(([^)]*)\) (?:(\d+) times|twice)/g,
    (_, block, n = 2) => Array(+n).fill(block).join(', '),
  );
  const steps = expanded.split(', ');
  const row = [];
  for (let i = 0; i < steps.length; i++) {
    const [, type, n] = steps[i].match(/^(sc|mdc|ch) (\d+)$/) ?? [];
    if (!type) throw new Error(`can't read "${steps[i]}" in "${text}"`);
    if (type === 'ch' && steps[++i] !== `sk ${n}`)
      throw new Error(`chain and skip don't match in "${text}"`);
    row.push(...Array(+n).fill(type));
  }
  return row;
};

export const crochet = (texts, colors) => {
  const shown = []; // shown[i][x] is the color you'd see
  let previous = Array(WIDTH).fill('sc'); // the foundation chain
  texts.forEach((text, i) => {
    const row = parseRow(text);
    const fail = (why) => {
      throw new Error(`rows ${2 * i + 1}-${2 * i + 2}: ${why}: ${text}`);
    };
    if (row.length !== WIDTH) fail(`${row.length} stitches`);
    if (row[0] !== 'sc' || row[WIDTH - 1] !== 'sc') fail('edge is not sc');
    if (/ch,ch,ch,ch/.test(row.join())) fail('chain longer than 3');
    // Wrong-side rows repeat what's there, so they read the same backwards
    if (row.join() !== [...row].reverse().join()) fail('not symmetrical');
    shown.push(row.map(() => colors[i]));
    row.forEach((s, x) => {
      const gap = previous[x] === 'ch';
      if (s === 'mdc' && !gap) fail(`mdc at ${x + 1} with no skipped stitch`);
      if (s === 'sc' && gap) fail(`sc at ${x + 1} over a chain`);
      if (s === 'ch' && gap) fail(`stitch ${x + 1} skipped twice`);
      if (s === 'mdc') shown[i - 1][x] = colors[i];
    });
    previous = row;
  });
  if (previous.includes('ch')) throw new Error('unfilled gap at the end');
  return shown;
};

export const check = (texts) => {
  const colors = chart.map((l) => l.color);
  if (texts.length !== chart.length) throw new Error('wrong number of rows');
  crochet(texts, colors).forEach((row, i) =>
    row.forEach((color, x) => {
      const {cells, leafColor} = chart[i];
      if (color !== (cells[x] ? leafColor : 'cream'))
        throw new Error(`wrong color at line ${i + 1}, stitch ${x + 1}`);
    }),
  );
};

export const allRowTexts = stitches.map(rowText);

if (process.argv[1] === import.meta.filename) {
  check(allRowTexts);
  const same = (a, b) =>
    allRowTexts
      .slice(a * PAIRS_PER_LEAF, (a + 1) * PAIRS_PER_LEAF)
      .map((t, i) => t === allRowTexts[b * PAIRS_PER_LEAF + i]);
  console.log(`${chart.length} pairs of rows, ${WIDTH} stitches, all good`);
  console.log('pairs where leaf 1 differs from 2:', same(0, 1).indexOf(false));
  allRowTexts.slice(0, 24).forEach((t, i) => console.log(2 * i + 1, t));
  console.log('--');
  allRowTexts.slice(72, 97).forEach((t, i) => console.log(2 * i + 145, t));
  const n = {};
  stitches.forEach((row, i) =>
    row.forEach((s) => {
      const key = `${chart[i].color} ${s}`;
      n[key] = (n[key] ?? 0) + 1;
    }),
  );
  console.log(n);
}
