// The pictures in the pattern, as settings for render.js. Positions are in
// inches from the middle of the scarf, so row 1 is at y = -29.
const step = {w: 1100, h: 900, tall: 1.7, x: -1.18, y: -28.62};
const close = {w: 1200, h: 780, tall: 1.82, x: -1.0, y: -28.2};

// Labels point `at` a [stitch, row] from a spot in percent of the picture's width.
export const stepShots = {
  skip: {
    ...step,
    file: 'step-skip',
    query: 'pairs=2&halfPair',
    labels: [
      {text: 'ch 3', at: [15, 3.1], from: [70, 9]},
      {text: '3 skipped sts', at: [15, 2], from: [70, 70]},
    ],
  },
  back: {
    ...step,
    file: 'step-back',
    query: 'pairs=2',
    labels: [
      {text: 'sc on sc', at: [13, 3.9], from: [26, 9]},
      {text: 'chain over chain', at: [15, 4], from: [70, 9]},
    ],
  },
  drop: {
    ...step,
    file: 'step-drop',
    query: 'pairs=3&halfPair',
    labels: [
      {text: 'mdc', at: [11, 4], from: [14, 6]},
      {text: 'goes in here', at: [15, 2.6], from: [70, 70]},
    ],
  },
  insert: {
    ...close,
    file: 'step-insert',
    query: 'pairs=3&halfPair&stop=16&scene=insert',
    labels: [
      {text: 'yarn over', at: [15.7, 5.2], from: [30, 9]},
      {text: 'both chains stay behind', at: [12.2, 3.4], from: [22, 58]},
      {text: 'under both loops', at: [15.1, 2.05], from: [72, 60]},
    ],
  },
  pull: {
    ...close,
    file: 'step-pull',
    query: 'pairs=3&halfPair&stop=16&scene=pull',
    labels: [
      {text: '3 loops on the hook', at: [15.9, 6.4], from: [30, 8]},
      {text: 'one tall loop', at: [14.75, 3], from: [28, 58]},
    ],
  },
  change: {
    ...close,
    x: 4.2,
    y: -28.65,
    file: 'step-change',
    query: 'pairs=1&stop=36&scene=change&wrongSide',
    labels: [
      {text: '2 loops left', at: [35.9, 3.3], from: [74, 6]},
      {text: 'rust goes over the hook', at: [38.4, 2.6], from: [24, 9]},
      {text: '6 in tail', at: [37.55, -1], from: [66, 56]},
      {text: 'cream waits', at: [38.4, -1.2], from: [13, 53]},
    ],
  },
  carry: {
    ...close,
    tall: 2.5,
    x: 4.1,
    y: -27.95,
    file: 'step-carry',
    query: 'pairs=5&scene=carry',
    labels: [
      {text: 'a loose step up the edge', at: [38, 5.2], from: [78, 58]},
      {text: 'rust waits here', at: [38.6, 7.2], from: [84, 24]},
    ],
  },
};

const shots = {
  worn: {
    w: 1870,
    h: 2420,
    passes: 120,
    query: 'view=worn&x=-0.5&y=-7.6&tall=48&turn=-14&backdrop=%236f6a52',
  },
  flat: {w: 3000, h: 520, tall: 12.8, passes: 80, query: 'sideways'},
  leaf: {w: 1500, h: 1560, tall: 10.1, y: -14.6, passes: 96, query: 'tilt=0'},
  corner: {
    w: 1300,
    h: 850,
    tall: 5.6,
    x: 2.1,
    y: -28.9,
    passes: 96,
    query: 'tilt=20&detail=2',
  },
  back: {
    w: 1300,
    h: 720,
    tall: 5.6,
    x: 0,
    y: -25.5,
    passes: 80,
    query: 'wrongSide',
  },
};
for (const {file, ...shot} of Object.values(stepShots))
  shots[file] = {
    ...shot,
    passes: 96,
    query: `${shot.query}&unfinished&detail=2`,
  };

export const allShots = Object.entries(shots).map(
  ([file, {w, h, tall, x, y, passes, query}]) => [
    file,
    Object.entries({w, h, tall, x, y, passes})
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${value}`)
      .join('&') + `&${query}`,
  ],
);
