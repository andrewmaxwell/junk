// F and k for each named pattern, mostly from Pearson's and Munafo's catalogs. Crescents and
// Waves were found by scanning for settings that keep moving and never die out: on a small body
// the pulses of the usual ones (F 0.014, k 0.045) meet themselves and vanish.
// growth and crowding shape the body: how fast the surface grows next to the chemistry, and how
// much the tips outgrow the hollows.
export const presets = {
  maze: {
    name: 'Maze',
    desc: 'Horns push out and the stripes wrap around them in spirals.',
    feed: 0.029,
    kill: 0.057,
    growth: 0.008,
    crowding: 12,
  },
  mitosis: {
    name: 'Mitosis',
    desc: 'Each spot raises a knob, and splits whenever growth makes room.',
    feed: 0.0367,
    kill: 0.064,
    growth: 0.018,
    crowding: 2,
  },
  coral: {
    name: 'Coral',
    desc: 'Ridges fold into a brain coral with blunt horns.',
    feed: 0.0545,
    kill: 0.062,
    growth: 0.008,
    crowding: 14,
  },
  solitons: {
    name: 'Solitons',
    desc: 'Evenly spaced studs, each keeping its distance from the rest.',
    feed: 0.03,
    kill: 0.062,
    growth: 0.02,
    crowding: 1.5,
  },
  worms: {
    name: 'Worms',
    desc: 'Worms join into a net, leaving deep pits like a sponge’s.',
    feed: 0.078,
    kill: 0.061,
    growth: 0.018,
    crowding: 1,
  },
  thorns: {
    name: 'Thorns',
    desc: 'A lumpy fruit bristling with knobs and short ridges.',
    feed: 0.05,
    kill: 0.0645,
    growth: 0.012,
    crowding: 6,
  },
  holes: {
    name: 'Holes',
    desc: 'B covers nearly everything, so it swells and folds like dough.',
    feed: 0.039,
    kill: 0.058,
    growth: 0.008,
    crowding: 10,
  },
  movingSpots: {
    name: 'Moving spots',
    desc: 'Wandering spots leave lumps wherever they linger. Never settles.',
    feed: 0.014,
    kill: 0.054,
    growth: 0.04,
    crowding: 8,
  },
  crescents: {
    name: 'Crescents',
    desc: 'Waves sweep around and around it, adding a little each time. Never settles.',
    feed: 0.012,
    kill: 0.051,
    growth: 0.04,
    crowding: 8,
  },
  waves: {
    name: 'Waves',
    desc: 'Pulses circle the body and break up against each other. Never settles.',
    feed: 0.018,
    kill: 0.047,
    growth: 0.02,
    crowding: 8,
  },
  chaos: {
    name: 'Chaos',
    desc: 'B covers it, then tears open and heals over again. Never settles.',
    feed: 0.026,
    kill: 0.051,
    growth: 0.008,
    crowding: 10,
  },
};

// Colors from no B to the most B.
export const palettes = {
  Reef: ['#b3302a', '#f08a5a', '#fff0d6'],
  Lagoon: ['#0b4a5c', '#2aa79b', '#ffe0a0'],
  Ink: ['#efe6d6', '#8fa3bd', '#1b2d52'],
  Ember: ['#3a0d0a', '#d2451c', '#ffd06a'],
  Glow: ['#12402a', '#4a9a3c', '#eef8c4'],
  Orchid: ['#552066', '#d0588f', '#ffe4d0'],
};
