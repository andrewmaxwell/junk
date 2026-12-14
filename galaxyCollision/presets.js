/*
Two-galaxy encounters: the companion's mass (the main galaxy weighs 1), how
close they'd pass if they were points (pericenter, in units of 3 kpc, about
one disk scale length), and each disk's tilt against the orbit in Toomre &
Toomre's (inc, omega) angles (see orient in galaxies.js).

`view` is where the camera looks from, and `reach` how far from the center it
takes in (units of 3 kpc); the camera stays put, so it's chosen to keep the
first pass, the swing out and the merger in view. Without one, it's
6 + 2 × pericenter. Captions say what each is and isn't; only the Antennae's angles come from a
published model.
*/
export const presets = {
  antennae: {
    name: 'The Antennae',
    // turned so the galaxies swing apart across the wider side of the screen
    view: {yaw: 0.37, pitch: 1.0},
    reach: 12,
    massB: 1,
    typeB: 'spiral',
    pericenter: 2.5,
    incA: 60,
    omegaA: 30,
    incB: 60,
    omegaB: 60,
    caption:
      'Two equal spirals, tilted as in Karl et al.’s (2010) model of the Antennae (NGC 4038/39): each throws out a long tail on the first pass, then they fall back and merge.',
  },
  whirlpool: {
    name: 'Whirlpool',
    view: {yaw: 0.5, pitch: 1.1},
    massB: 0.3,
    typeB: 'elliptical',
    pericenter: 4,
    incA: 0,
    omegaA: 0,
    incB: 0,
    omegaB: 0,
    caption:
      'A small galaxy swings past a spiral in the direction its disk turns, raising two grand-design arms and a bridge: the kind of pass thought to have shaped M51.',
  },
  cartwheel: {
    name: 'Cartwheel',
    view: {yaw: 0.3, pitch: 0.35},
    massB: 0.35,
    typeB: 'elliptical',
    pericenter: 0.2,
    incA: 90,
    omegaA: 90,
    incB: 0,
    omegaB: 0,
    caption:
      'A small, dense galaxy drops straight through a disk. Its stars fall inward, then rebound, sending rings outward like ripples in a pond, as in the Cartwheel Galaxy.',
  },
  retrograde: {
    name: 'Prograde vs retrograde',
    view: {yaw: 0, pitch: 1.3},
    reach: 15,
    massB: 1,
    typeB: 'spiral',
    pericenter: 3,
    incA: 0,
    omegaA: 0,
    incB: 180,
    omegaB: 0,
    caption:
      'One pass, felt by a disk spinning with the orbit and one spinning against it. The first loses about a quarter of its stars to long tails, the second about 2%: Toomre & Toomre’s key finding.',
  },
  milkomeda: {
    name: 'Milky Way & Andromeda',
    view: {yaw: 0.8, pitch: 0.5},
    massB: 1.2,
    typeB: 'spiral',
    pericenter: 1,
    incA: 30,
    omegaA: 45,
    incB: 120,
    omegaB: -60,
    caption:
      'Two big spirals of similar mass falling together almost head-on, as the Milky Way and Andromeda will in about 4 billion years. Their real tilts aren’t modeled.',
  },
  // several galaxies falling together, different for each seed
  group: {
    name: 'Compact group',
    view: {yaw: 0.5, pitch: 0.6},
    group: 5,
    caption:
      'Five galaxies of random size and tilt, close together, like a Hickson compact group: they tear at each other and merge into one.',
  },
};
