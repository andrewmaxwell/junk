/*
Two-galaxy encounters: the companion's mass (the main galaxy weighs 1), how
close they'd pass if they were points (pericenter, in units of 3 kpc, about
one disk scale length), and each disk's tilt against the orbit in Toomre &
Toomre's (inc, omega) angles (see orient in galaxies.js).

`view` is where the camera looks from, and `reach` how far from the center it
takes in (units of 3 kpc); the camera stays put, so it's chosen to keep the
first pass, the swing out and the merger in view. Without one, it's
6 + 2 × pericenter. Captions say what each is and isn't; only the Antennae's and the Milky Way
and Andromeda's angles come from published measurements.
*/
export const presets = {
  antennae: {
    name: 'The Antennae',
    // turned so the galaxies swing apart across the wider side of the screen
    view: {yaw: 0.37, pitch: 1.0},
    // Leave room for the upper tidal arc around 300 Myr.
    reach: 14,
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
      'One pass, felt by a disk spinning with the orbit and one spinning against it. The first loses nearly a third of its stars to long tails, the second about 2%: Toomre & Toomre’s key finding.',
  },
  milkomeda: {
    name: 'Milky Way & Andromeda',
    view: {yaw: 0.8, pitch: 0.5},
    reach: 16,
    // Andromeda's mass over the Milky Way's, and both disks' tilts against
    // their orbit, from Sawala et al.'s (2025) masses (1.0 and 1.3 × 10¹²
    // suns), Andromeda's Gaia DR3 proper motion (Salomon et al. 2021: 68
    // km/s sideways once the Sun's motion is taken out) and the disks' spins
    // in van der Marel et al. (2012). Across the proper motion's 1σ range the
    // Milky Way's tilt runs 90–150° and Andromeda's 40–107°. The point-mass
    // pass would be ~150 kpc apart, but these halos are cut off at 37 kpc, so
    // they pass at 12 kpc and merge about 1 Gyr later. At 18 kpc they swing
    // out to 88 kpc, half the box, where its periodic copies pull hard
    // enough to make the orbit unreliable (they fall back at 1.8 Gyr). Before
    // the grid's background was taken out (BACKGROUND in sim.js) that pass
    // seemed to fly apart for good.
    massB: 1.3,
    typeB: 'spiral',
    pericenter: 4,
    incA: 120,
    omegaA: 162,
    incB: 72,
    omegaB: -57,
    caption:
      'The Milky Way and Andromeda (1.3 times its mass), tilted and moving as Hubble and Gaia measure them, if they merge: Sawala et al. (2025) give that even odds within 10 billion years. Their halos are smaller here than real ones, so they pass closer and sooner.',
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
