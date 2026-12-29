// Fills in the parts of pattern.html that come from the pattern itself: the
// chart, the written rows, and the labels on the step pictures.
import {
  chart,
  stitches,
  rowParts,
  leafColors,
  fringe,
  WIDTH,
  GAUGE,
  PAIRS_PER_LEAF as LEAF,
} from './pattern.js';
import {stepShots} from './shots.js';

const colors = {
  cream: '#f0e6d0',
  rust: '#9a3f1f',
  mustard: '#c68a24',
  olive: '#5f6430',
};
// Keep "ch 3" and "4 times" from breaking across lines
const tidy = (text) =>
  text
    .replace(/(\w+|\)) (\d+|twice|times)\b/g, '$1\u00a0$2')
    .replace(/ times/g, '\u00a0times');
const parts = stitches.map((s) => rowParts(s).map(tidy));
const texts = parts.map((p) => p.join(', '));
const MIDDLE = 3 * LEAF;
const tipStart = (leaf) => leaf * LEAF;
const stemStart = (leaf) => MIDDLE + 1 + leaf * LEAF;

// The scarf in order, as numbered chips
document.querySelector('.order').innerHTML = [
  ...leafColors.map((c, i) => [`Leaf ${i + 1}`, c, 'tip first']),
  ['Middle', 'cream', '2 rows'],
  ...[...leafColors]
    .reverse()
    .map((c, i) => [`Leaf ${i + 4}`, c, 'stem first']),
]
  .map(
    ([name, c, how]) =>
      `<li><i class="${c}"></i><strong>${name}</strong><span>${c}, ${how}</span></li>`,
  )
  .join('');

// Chart: leaf 1 as crocheted, first row at the bottom
{
  const cw = 13;
  const ch = 20;
  const left = 62;
  const top = 34;
  const right = left + WIDTH * cw;
  const rows = chart.slice(0, LEAF);
  const label = (x, y, text, extra = '') =>
    `<text x="${x}" y="${y}" ${extra}>${text}</text>`;
  let svg = '';
  rows.forEach(({cells, color}, i) => {
    const y = top + (LEAF - 1 - i) * ch;
    cells.forEach((leaf, x) => {
      const fill = colors[leaf ? 'rust' : 'cream'];
      svg += `<rect x="${left + x * cw}" y="${y}" width="${cw}" height="${ch}" fill="${fill}"/>`;
    });
    const up = `${2 * i + 1}–${2 * i + 2}`;
    const down = `${2 * (LEAF - i) - 1}–${2 * (LEAF - i)}`;
    svg += label(left - 22, y + 14, up, 'text-anchor="end"');
    svg += label(right + 22, y + 14, down);
    for (const x of [left - 17, right + 6])
      svg += `<rect x="${x}" y="${y + 4.5}" width="11" height="11" rx="2" fill="${colors[color]}" stroke="#8a7a62" stroke-width=".6"/>`;
  });
  for (let x = 0; x <= WIDTH; x++)
    svg += `<path d="M${left + x * cw} ${top}v${LEAF * ch}" class="${x === 18 || x === 19 ? 'center' : ''}"/>`;
  for (let y = 0; y <= LEAF; y++)
    svg += `<path d="M${left} ${top + y * ch}h${WIDTH * cw}"/>`;
  svg += label(left - 6, 14, 'Leaves 1–3', 'text-anchor="end" class="head"');
  svg += label(left - 6, 27, 'read up ↑', 'text-anchor="end"');
  svg += label(right + 6, 14, 'Leaves 4–6', 'class="head"');
  svg += label(right + 6, 27, 'read down ↓');
  const bottom = top + LEAF * ch + 15;
  for (const n of [1, 10, 19, 28, 37])
    svg += label(left + (n - 0.5) * cw, bottom, n, 'text-anchor="middle"');
  document.querySelector('#chart').innerHTML =
    `<svg viewBox="-8 0 ${right + 78} ${bottom + 6}">${svg}</svg>`;
}

// Written rows, with a box to tick for each leaf
const rowTable = (id, leaves, start, notes) => {
  const lines = Array.from({length: LEAF}, (_, i) => {
    const versions = leaves.map((_, n) => texts[start(n) + i]);
    const usual = versions[versions.length - 1];
    const [before, center, after] = parts[start(leaves.length - 1) + i];
    const {color} = chart[start(0) + i];
    const shown = color === 'cream' ? 'cream' : 'leaf';
    const note = notes[i];
    if (!note && versions.some((v) => v !== usual))
      throw new Error(`${id} line ${i + 1} differs between leaves`);
    const before1 = note
      ? `<tr class="${shown}"><td colspan="3"></td><td colspan="3">${note}</td></tr>`
      : '';
    return `${before1}<tr class="row ${shown}">
      <td class="ticks">${leaves.map(() => '<b></b>').join('')}</td>
      <td class="number">${2 * i + 1}</td>
      <td class="color">${shown}</td>
      <td class="part">${before}</td>
      <td class="part center">${center}</td>
      <td class="part">${after}</td>
    </tr>`;
  });
  document.querySelector(id).innerHTML = `<thead><tr>
      <th class="ticks">${leaves.map((n) => `<b>${n}</b>`).join('')}</th>
      <th>Row</th><th>Yarn</th><th>Stitches 1 to 18</th><th class="center">Stitch 19</th><th>Stitches 20 to 37</th>
    </tr></thead><tbody>${lines.join('')}</tbody>`;
};
rowTable('#tipFirst', [1, 2, 3], tipStart, {
  0: '<em>Leaf 1, row 1:</em> sc in each ch, as above. <em>Leaves 2 and 3, row 1:</em>',
});
rowTable('#stemFirst', [4, 5, 6], stemStart, {
  0: `<em>Leaf 4, row 1:</em> <span class="first">${texts[stemStart(0)]}</span>. <em>Leaves 5 and 6, row 1:</em>`,
});
document.querySelector('#middle').innerHTML =
  `<strong>Middle, row 1 (RS), cream:</strong> <span class="row">${texts[MIDDLE]}</span>. <strong>Row 2 (WS):</strong> work back as usual. The single gap in the center lets the two olive stems join.`;

// How many strands to cut: 2 per fringe, both ends
document.querySelector('#strands').textContent = leafColors
  .map((c) => `${fringe.filter((f) => f === c).length * 4} ${c}`)
  .join(', ');
document.querySelector('#fringeOrder').innerHTML = fringe
  .map((c) => `<i class="${c}"></i>`)
  .join('');

// Step pictures, with labels pinned to stitches
for (const box of document.querySelectorAll('.shot')) {
  const {file, query, x, y, tall, w, h, labels} = stepShots[box.dataset.steps];
  const wide = (tall * w) / h;
  box.innerHTML = `<img src="images/${file}.jpg" alt="">`;
  const side = query.includes('wrongSide') ? -1 : 1;
  const place = ([stitch, row]) => {
    const u = (stitch - (WIDTH + 1) / 2) / GAUGE.stitches;
    const v = (row - 0.5) / GAUGE.rows - chart.length / GAUGE.rows;
    return [
      50 + ((u - x) / wide) * 100 * side,
      (50 - ((v - y) / tall) * 100) * (h / w),
    ];
  };
  let svg = '';
  for (const {text, at, from} of labels) {
    const [ax, ay] = place(at);
    const [bx, by] = from;
    svg += `<path d="M${bx} ${by}L${ax} ${ay}"/><circle cx="${ax}" cy="${ay}" r="1.1"/>`;
    box.insertAdjacentHTML(
      'beforeend',
      `<span style="left:${bx}%;top:${(by / (h / w)).toFixed(2)}%">${text}</span>`,
    );
  }
  box.insertAdjacentHTML(
    'beforeend',
    `<svg viewBox="0 0 100 ${(100 * h) / w}">${svg}</svg>`,
  );
}
document.body.dataset.ready = 'yes';
