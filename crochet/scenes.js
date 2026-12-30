// What happens in the video. Each scene has a length in seconds, settings for
// render.js, and `at(t)`, which says where the camera is, how much has been
// crocheted, what the hook is doing, and what's written on the screen.
import {
  chart,
  stitches,
  rowParts,
  WIDTH,
  GAUGE,
  PAIRS_PER_LEAF as LEAF,
} from './pattern.js';
import {ease, isDone} from './working.js';

export const FPS = 30;
export const ink = '#2f261e';
export const paper = '#f7f1e4';
export const colors = {
  cream: '#f0e6d0',
  rust: '#9a3f1f',
  mustard: '#c68a24',
  olive: '#5f6430',
};

const ROWS = 2 * chart.length;
const inchX = (stitch) => (stitch - (WIDTH + 1) / 2) / GAUGE.stitches;
const inchY = (row) => (row - ROWS / 2) / GAUGE.rows;
const mix = (a, b, t) => a + (b - a) * t;

// A caption that comes and goes
const say = (t, lines) => {
  const now = lines.findLast(([start]) => t >= start);
  if (!now) return [];
  const next = lines[lines.indexOf(now) + 1]?.[0] ?? Infinity;
  const [start, title, body] = now;
  const alpha = ease(start, start + 0.35, t) * (1 - ease(next - 0.3, next, t));
  return [['caption', title, body, +alpha.toFixed(3)]];
};

// Works one row with the hook. Stitches start slow and speed up after the first
// few. Rows count from 1.
const seconds = {sc: 1.3, ch: 0.7, mdc: 2.6};
const workRow = (row, {slow = 4, fast = 0.09, quicken = 0.62, times = {}}) => {
  const wrongSide = row % 2 === 0;
  const types = stitches[Math.ceil(row / 2) - 1].map((s) =>
    wrongSide && s === 'mdc' ? 'sc' : s,
  );
  const ends = [];
  let total = 0;
  for (let k = 0; k < WIDTH; k++) {
    const x = wrongSide ? k : WIDTH - 1 - k;
    const base = times[k] ?? seconds[types[x]];
    total += Math.max(fast, base * quicken ** Math.max(0, k - slow + 1));
    ends.push(total);
  }
  const at = (t) => {
    const k = ends.findIndex((e) => t < e);
    // before the first row, the chain gets made
    if (t < 0)
      return {
        made: row > 1 ? WIDTH * row : Math.round(WIDTH * ease(-3.2, -0.6, t)),
      };
    if (k < 0) return {made: WIDTH * (row + 1)};
    const before = k ? ends[k - 1] : 0;
    const x = (wrongSide ? k : WIDTH - 1 - k) + 1;
    const type = types[x - 1];
    const f = +((t - before) / (ends[k] - before)).toFixed(4);
    const {color} = chart[Math.ceil(row / 2) - 1];
    // the color it goes into: an mdc skips back past the other color
    const down = type === 'mdc' ? row - 3 : row - 1;
    const below = chart[Math.max(0, Math.ceil(down / 2) - 1)].color;
    return {
      made: WIDTH * row + k + (isDone(type, f) ? 1 : 0),
      work: {x, row, type, f, color, below},
    };
  };
  // where the camera should look: the hook, smoothed over a second or so
  const follow = (t, reach = 0.7) => {
    let sum = 0;
    for (let i = -6; i <= 6; i++) {
      const s = Math.min(Math.max(t + (i / 6) * reach, 0), total - 0.01);
      const {x, f} = at(s).work;
      sum += x + (wrongSide ? f : -f);
    }
    return inchX(sum / 13);
  };
  return {at, follow, total};
};

const closeUp = 'detail=2&deep&unfinished&passes=48';
const lesson = (
  row,
  options,
  {lead = 1, tail = 1.5, tall = 2.5, dx, lines},
) => {
  const work = workRow(row, options);
  const wrongSide = row % 2 === 0;
  const edge = 1.0; // don't look far past the ends
  return {
    seconds: lead + work.total + tail,
    query: `pairs=${Math.ceil(row / 2)}&${closeUp}${wrongSide ? '&wrongSide' : ''}`,
    at: (t) => {
      const limit = inchX(WIDTH) - edge;
      const x = Math.min(Math.max(work.follow(t - lead), -limit), limit);
      return {
        x: x + (dx ?? 0),
        y: inchY(row) - 0.19 * tall,
        tall,
        ...work.at(t - lead),
        text: say(t, lines),
      };
    },
  };
};

// Every written row of a leaf, with the leaf growing beside the words
const leafRows = (leaf, {title, notes = {}, label}) => {
  const each = 6;
  const start = leaf * LEAF + (leaf > 2 ? 1 : 0);
  return {
    seconds: 3.5 + LEAF * each + 1.5,
    query: `pairs=${start + LEAF}&from=${Math.max(0, start - 3)}&unfinished&detail=0.75`,
    passes: 32,
    at: (t) => {
      const s = t - 3.5;
      const i = Math.min(Math.max(Math.floor(s / each), 0), LEAF - 1);
      const line = start + i;
      const local = s - i * each;
      const row = 2 * line + 1;
      const done = local / 1.5;
      const back = (local - 1.8) / 1.0;
      const made =
        s < 0
          ? WIDTH * row
          : Math.round(
              WIDTH *
                (row +
                  Math.min(Math.max(done, 0), 1) +
                  Math.min(Math.max(back, 0), 1)),
            );
      const color = chart[line].color;
      const text =
        s < 0
          ? [['heading', title, label]]
          : [
              [
                'row',
                {
                  row: 2 * i + 1,
                  color,
                  parts: rowParts(stitches[line]),
                  note: notes[i],
                  back: back > 0,
                  progress: i,
                  total: LEAF,
                },
              ],
            ];
      return {x: 4.35, y: inchY(2 * start + LEAF), tall: 10.6, made, text};
    },
  };
};

// Several leaves going by quickly
const quickLeaves = (first, last, secondsLong, lines) => {
  const start = first * LEAF + (first > 2 ? 1 : 0);
  const end = last * LEAF + (last > 2 ? 1 : 0) + LEAF;
  return {
    seconds: secondsLong,
    query: `pairs=${end}&from=${Math.max(0, start - 22)}&unfinished&detail=0.75`,
    at: (t) => {
      const p = ease(0.3, secondsLong - 1.2, t);
      const row = mix(2 * start, 2 * end, p);
      return {
        y: inchY(row) - 2.4,
        tall: 11,
        made: Math.round(WIDTH * (row + 1)),
        text: say(t, lines),
      };
    },
  };
};

const middleStart = 3 * LEAF;

export const scenes = {
  title: {
    seconds: 9,
    query: 'view=worn&backdrop=%236f6a52&detail=0.5&passes=72',
    at: (t) => ({
      x: 8.5,
      y: -8.5,
      tall: 46,
      turn: mix(-30, 8, ease(-2, 11, t)),
      text: [['title', +ease(0.4, 1.4, t).toFixed(3)]],
    }),
  },

  tour: {
    chapter: 'Windfall',
    seconds: 13,
    query: 'to=100&detail=0.75',
    at: (t) => ({
      y: mix(-24.5, -4, ease(-1.5, 14.5, t)),
      tall: mix(9, 11.5, ease(0, 13, t)),
      tilt: 12,
      text: say(t, [
        [
          0.4,
          'Six leaves, one color at a time',
          'It looks like two colors in every row, but you only ever hold one.',
        ],
        [
          5,
          'There’s one new stitch to learn',
          'You need to know chain, single crochet, double crochet and how to change colors.',
        ],
        [
          9.2,
          'These are computer drawings',
          'An AI designed this scarf and drew every stitch from the pattern. Nobody has crocheted it yet.',
        ],
      ]),
    }),
  },

  materials: {
    chapter: 'What you need',
    seconds: 15,
    query: 'from=20&to=54&detail=0.75',
    at: (t) => ({
      x: 4.4,
      y: mix(-15.4, -14.2, t / 15),
      tall: 10.6,
      text: [['materials', +ease(0.2, 0.8, t).toFixed(3)]],
    }),
  },

  start: {
    chapter: 'Starting chain and first rows',
    ...lesson(
      1,
      {slow: 3},
      {
        lead: 3.5,
        lines: [
          [0.2, 'Ch 38 in cream', 'That’s 37 stitches, plus 1 to turn.'],
          [
            3.7,
            'Row 1, right side',
            'Sc in the 2nd ch from the hook and in each ch across. 37 sc.',
          ],
        ],
      },
    ),
  },

  change: {
    chapter: 'Changing color',
    seconds: 13,
    query: `pairs=1&${closeUp}&wrongSide`,
    at: (t) => ({
      x: 4.0,
      y: -29.0,
      tall: 2.4,
      made: WIDTH * 3 - (t > 9.6 ? 0 : 1),
      change: +Math.min(Math.max((t - 1) / 10, 0), 1).toFixed(4),
      text: say(t, [
        [
          0.2,
          'Row 2, wrong side: stop before the last sc is done',
          'Sc back across. In the last one, leave 2 loops on the hook.',
        ],
        [
          4,
          'Lay the new color over the hook',
          'Let go of the cream, but don’t cut it. Leave a 6 in tail on the rust.',
        ],
        [
          7.4,
          'Pull it through both loops',
          'You always change color in the last sc of a wrong-side row.',
        ],
      ]),
    }),
  },

  gaps: {
    chapter: '1. Leave gaps',
    ...lesson(
      3,
      {slow: 9, quicken: 0.7},
      {
        lead: 1.2,
        lines: [
          [0.2, '1. Leave gaps', 'Turn, ch 1. Now sc 1.'],
          [
            2.6,
            'Ch 3, sk 3',
            'Chain 3, skip 3 stitches, and sc in the next one.',
          ],
          [
            9,
            'Chain as many as you skip',
            'The cream stitches you skipped are waiting for the next cream row.',
          ],
        ],
      },
    ),
  },

  back: {
    chapter: '2. Come back the same way',
    ...lesson(
      4,
      {slow: 6},
      {
        lines: [
          [
            0.2,
            '2. Come back the same way',
            'On the wrong side, sc in each sc and chain over each chain.',
          ],
          [
            5.5,
            'Don’t work into the chains',
            'Each gap now has two chains across it. Change to cream in the last sc.',
          ],
        ],
      },
    ),
  },

  fill: {
    chapter: '3. Fill the gaps: the mosaic double crochet',
    ...lesson(
      5,
      {slow: 6, quicken: 0.72, times: {1: 17}},
      {
        tall: 2.3,
        lines: [
          [
            0.2,
            '3. Fill the gaps from above',
            'Sc 1, then the new stitch: mosaic double crochet, or mdc.',
          ],
          [2.3, 'Yarn over', 'Keep both rust chains behind your hook.'],
          [
            4.9,
            'Go into the skipped stitch, three rows down',
            'Front to back, under both loops. It’s the same color as your yarn.',
          ],
          [
            9,
            'Pull up a tall loop',
            'Bring it up to the height of the row you’re on. 3 loops on the hook.',
          ],
          [12.4, 'Yarn over, pull through 2', ''],
          [
            15.2,
            'Yarn over, pull through 2 again',
            'The long stitch covers both chains.',
          ],
          [
            19.6,
            'One mdc for each skipped stitch',
            'Leave the chains behind it unworked. The next sc goes in the next real stitch.',
          ],
        ],
      },
    ),
  },

  carry: {
    chapter: 'The edge, and what to watch for',
    seconds: 15,
    query: `pairs=5&${closeUp}`,
    at: (t) => ({
      x: mix(4.0, 3.6, ease(0, 15, t)),
      y: -28.35,
      tall: mix(2.9, 3.3, ease(0, 15, t)),
      scene: 'carry',
      text: say(t, [
        [
          0.2,
          'Don’t cut the color you’re not using',
          'Leave it at the edge and bring it up loosely. The border hides it.',
        ],
        [
          5,
          'Turn, then ch 1, on every row',
          'That ch 1 doesn’t count. The other chains do, so every row has 37 stitches.',
        ],
        [
          10,
          'Every row is a mirror image',
          'Mark stitch 19, the center. If the halves don’t match, you’ll know early.',
        ],
      ]),
    }),
  },

  leaf1: {
    chapter: 'Leaf 1, row by row',
    ...leafRows(0, {
      title: 'Leaf 1: rust',
      label: 'Every row, tip first. Pause whenever you need to.',
      notes: {
        0: 'Leaves 2 and 3 start differently. That’s coming up.',
        1: 'Join rust at the end of row 2.',
        23: 'Cut the rust after this one.',
      },
    }),
  },

  leaves23: {
    chapter: 'Leaves 2 and 3',
    ...quickLeaves(1, 2, 15, [
      [
        0.2,
        'Leaf 2: mustard. Leaf 3: olive.',
        'The same 48 rows again, except for row 1.',
      ],
      [
        4.2,
        'Leaves 2 and 3, row 1',
        `${rowParts(stitches[LEAF]).join(', ')}. The rest is the same.`,
      ],
      [11.4, 'Don’t cut the olive', 'Leaf 4 needs it.'],
    ]),
  },

  middle: {
    chapter: 'The middle',
    seconds: 11,
    query: `pairs=${middleStart + 1}&from=${middleStart - 14}&unfinished`,
    at: (t) => ({
      y: inchY(2 * middleStart) - 0.9,
      tall: 5.2,
      made: Math.round(
        WIDTH * (2 * middleStart + 1 + ease(1, 3.5, t) + ease(4.2, 6.2, t)),
      ),
      text: say(t, [
        [
          0.2,
          'The middle: two cream rows',
          `Row 1: ${rowParts(stitches[middleStart]).join(', ')}. Row 2 is back the same way.`,
        ],
        [
          7,
          'Just one gap, in the center',
          'It lets the two olive stems join. Pick the olive back up in the last sc.',
        ],
      ]),
    }),
  },

  leaf4: {
    chapter: 'Leaf 4, row by row',
    ...leafRows(3, {
      title: 'Leaf 4: olive',
      label: 'The same leaf, upside down. The leaf color goes first now.',
      notes: {
        0: 'Leaves 5 and 6 start differently. That’s coming up.',
        22: 'Cut the olive after this one.',
      },
    }),
  },

  leaves56: {
    chapter: 'Leaves 5 and 6',
    ...quickLeaves(4, 5, 14, [
      [
        0.2,
        'Leaf 5: mustard. Leaf 6: rust.',
        'The same 48 rows as leaf 4, except for row 1.',
      ],
      [
        4.2,
        'Leaves 5 and 6, row 1',
        `${rowParts(stitches[4 * LEAF + 1]).join(', ')}. The rest is the same.`,
      ],
      [
        10.4,
        'Keep the cream, cut the rest',
        'Join each new color in the last sc of the leaf before.',
      ],
    ]),
  },

  border: {
    chapter: 'Border',
    seconds: 17,
    query: 'sideways&detail=0.5',
    at: (t) => {
      const one = ease(0.8, 9.2, t) * 566;
      const two = ease(10, 16, t) * 574;
      return {
        x: -4.4,
        tall: 38,
        made: Math.round(WIDTH * (ROWS + 1) + one + two),
        fringed: 0,
        text: say(t, [
          [
            0.2,
            'Round 1: cream, 566 sc',
            'Short ends: 3 sc in each corner, 35 between. Long sides: (sc in 5 row ends, skip 1) 48 times, sc 2.',
          ],
          [
            9.6,
            'Round 2: rust, 574 sc',
            'Sc in each sc, with 3 sc in the middle sc of each corner.',
          ],
        ]),
      };
    },
  },

  fringe: {
    chapter: 'Fringe and blocking',
    seconds: 19,
    query: 'to=14',
    at: (t) => ({
      y: -31.2,
      tall: 10.6,
      fringed: Math.floor(21 * Math.min(Math.max((t - 5.4) / 6.5, 0), 1)),
      text: say(t, [
        [
          0.2,
          'Block it first',
          'Wet it, press out the water in a towel, and pin it flat to 9½ by 58½ in until it’s dry.',
        ],
        [
          5,
          'Fringe: 21 at each end',
          'Fold two 12 in strands, pull the fold through from back to front, and pass the ends through the loop.',
        ],
        [
          12.4,
          'In this order, from either side',
          'Rust, mustard, olive, 3 times. Rust, mustard, rust. Then olive, mustard, rust, 3 times. Trim to 5 in.',
        ],
      ]),
    }),
  },

  end: {
    chapter: 'Finished',
    seconds: 16,
    query: 'view=worn&backdrop=%236f6a52&detail=0.5&passes=72',
    at: (t) => ({
      x: 8.5,
      y: -8.5,
      tall: mix(44, 48, ease(0, 16, t)),
      turn: mix(14, -22, ease(-1, 17, t)),
      text: [['end', +ease(0.6, 1.4, t).toFixed(3)]],
    }),
  },
};
