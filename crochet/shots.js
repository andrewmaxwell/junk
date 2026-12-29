// The pictures in the pattern, as settings for render.js. Positions are in
// inches from the middle of the scarf, so row 1 is at y = -29.
const step = {w: 1100, h: 900, tall: 1.7, x: -1.18, y: -28.62};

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
};

const shots = {
  worn: {
    w: 1870,
    h: 2420,
    passes: 120,
    query: 'view=worn&x=-0.5&y=-7.6&tall=48&turn=-14&backdrop=%236f6a52',
  },
  flat: {w: 3000, h: 520, tall: 12.8, passes: 80, query: 'sideways'},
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
