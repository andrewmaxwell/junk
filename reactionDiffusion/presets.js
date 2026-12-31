// F and k for each named pattern, mostly from Pearson's and Munafo's catalogs. Crescents and
// Waves were found by scanning for settings that keep moving and never die out in either view:
// on a small body the pulses of the usual ones (F 0.014, k 0.045) meet themselves and vanish.
// Mitosis sits a little inside its usual spot (k 0.0649), since drift would carry parts of the
// screen past where B can survive.
// growth and crowding shape the body: how fast the surface grows next to the chemistry, and how
// much the tips outgrow the hollows.
export const presets = {
  maze: {
    name: 'Maze',
    flat: 'Stripes wander until they lock into a labyrinth.',
    body: 'Horns push out and the stripes wrap around them in spirals.',
    feed: 0.029,
    kill: 0.057,
    growth: 0.008,
    crowding: 12,
  },
  mitosis: {
    name: 'Mitosis',
    flat: 'Spots grow and split in two, like dividing cells.',
    body: 'Each spot raises a knob, and splits whenever growth makes room.',
    feed: 0.0367,
    kill: 0.064,
    growth: 0.014,
    crowding: 2,
  },
  coral: {
    name: 'Coral',
    flat: 'Branches grow out and fill every gap.',
    body: 'Ridges fold into a brain coral with blunt horns.',
    feed: 0.0545,
    kill: 0.062,
    growth: 0.008,
    crowding: 14,
  },
  solitons: {
    name: 'Solitons',
    flat: 'Spots that keep their distance and stop dividing.',
    body: 'Evenly spaced studs, each keeping its distance from the rest.',
    feed: 0.03,
    kill: 0.062,
    growth: 0.008,
    crowding: 1.5,
  },
  worms: {
    name: 'Worms',
    flat: 'Worms that grow and curl into loops.',
    body: 'Worms join into a net, leaving deep pits like a sponge’s.',
    feed: 0.078,
    kill: 0.061,
    growth: 0.01,
    crowding: 1,
  },
  thorns: {
    name: 'Thorns',
    flat: 'Short stripes and dots that push each other into line.',
    body: 'A lumpy fruit bristling with knobs and short ridges.',
    feed: 0.05,
    kill: 0.0645,
    growth: 0.012,
    crowding: 6,
  },
  holes: {
    name: 'Holes',
    flat: 'A sheet that spreads out, riddled with holes.',
    body: 'B covers nearly everything, so it swells and folds like dough.',
    feed: 0.039,
    kill: 0.058,
    growth: 0.008,
    crowding: 10,
  },
  movingSpots: {
    name: 'Moving spots',
    flat: 'Spots that wander, split, and swallow each other.',
    body: 'Wandering spots leave lumps wherever they linger. Never settles.',
    feed: 0.014,
    kill: 0.054,
    growth: 0.03,
    crowding: 8,
  },
  crescents: {
    name: 'Crescents',
    flat: 'Crescents that swim, split, and wipe each other out. Never settles.',
    body: 'Waves sweep around and around it, adding a little each time. Never settles.',
    feed: 0.012,
    kill: 0.051,
    growth: 0.03,
    crowding: 8,
  },
  waves: {
    name: 'Waves',
    flat: 'Pulses that collide and break up into new ones. Never settles.',
    body: 'Pulses circle the body and break up against each other. Never settles.',
    feed: 0.018,
    kill: 0.047,
    growth: 0.02,
    crowding: 8,
  },
  chaos: {
    name: 'Chaos',
    flat: 'A boiling mix of spots and stripes. Never settles.',
    body: 'B covers it, then tears open and heals over again. Never settles.',
    feed: 0.026,
    kill: 0.051,
    growth: 0.008,
    crowding: 10,
  },
};

// Colors for each view.
// flat: five colors from no B to the most B, then the color of newborn B.
// body: from no B to the most B.
export const palettes = {
  Reef: {
    flat: ['#12060a', '#4d1420', '#b3302a', '#f08a5a', '#fff0d6', '#ffd35a'],
    body: ['#b3302a', '#f08a5a', '#fff0d6'],
  },
  Lagoon: {
    flat: ['#05141f', '#0b3c5d', '#1d8a99', '#e9c46a', '#fff4dc', '#ff7a59'],
    body: ['#0b4a5c', '#2aa79b', '#ffe0a0'],
  },
  Ink: {
    flat: ['#f2ede2', '#d8cfbf', '#8796a4', '#2c3b55', '#101828', '#b3263a'],
    body: ['#efe6d6', '#8fa3bd', '#1b2d52'],
  },
  Ember: {
    flat: ['#080403', '#3f0c0c', '#a8301a', '#ee8a2a', '#ffe9a8', '#fff27a'],
    body: ['#3a0d0a', '#d2451c', '#ffd06a'],
  },
  Glow: {
    flat: ['#020a04', '#0a3512', '#1d8a2b', '#86e36d', '#ecffe0', '#e4ff3a'],
    body: ['#12402a', '#4a9a3c', '#eef8c4'],
  },
  Orchid: {
    flat: ['#170a22', '#461656', '#a2327a', '#ef7b88', '#ffe2d2', '#6fdcff'],
    body: ['#552066', '#d0588f', '#ffe4d0'],
  },
};
