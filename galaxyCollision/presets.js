/*
Encounters between two galaxies, set by their masses, how close they'd pass
if they were points (pericenter), and how each disk is tilted against the
orbit: inclination 0 spins the same way the galaxies orbit each other
(prograde), 180 the opposite way (retrograde). Node turns the tilt around.
Names are of real systems these resemble; they're not exact models of them.
*/
export const presets = {
  'The Antennae': {
    massB: 1,
    typeB: 'spiral',
    pericenter: 1.5,
    incA: 60,
    nodeA: -30,
    incB: 60,
    nodeB: 150,
    view: {yaw: -1.2, pitch: 1.2, dist: 55},
  },
  'The Mice': {
    massB: 1,
    typeB: 'spiral',
    pericenter: 2.5,
    incA: 25,
    nodeA: -90,
    incB: 50,
    nodeB: 90,
    view: {yaw: -1.6, pitch: 0.4, dist: 55},
  },
  Whirlpool: {
    massB: 0.3,
    typeB: 'elliptical',
    pericenter: 4,
    incA: 0,
    nodeA: 0,
    incB: 0,
    nodeB: 0,
    view: {yaw: 0.5, pitch: 1.1, dist: 45},
  },
  // a small dense galaxy punched straight through the middle of a disk
  Cartwheel: {
    massB: 0.35,
    typeB: 'elliptical',
    pericenter: 0.2,
    incA: 90,
    nodeA: 0,
    incB: 0,
    nodeB: 0,
    view: {yaw: 0.3, pitch: 0.3, dist: 40},
  },
  // the same pass felt by a disk spinning with the orbit and one against it
  'Prograde vs retrograde': {
    massB: 1,
    typeB: 'spiral',
    pericenter: 3,
    incA: 0,
    nodeA: 0,
    incB: 180,
    nodeB: 0,
    view: {yaw: -1.57, pitch: 1.3, dist: 60},
  },
  'Milky Way & Andromeda': {
    massB: 1.5,
    typeB: 'spiral',
    pericenter: 2,
    incA: 30,
    nodeA: 45,
    incB: 120,
    nodeB: -60,
    view: {yaw: 0.8, pitch: 0.5, dist: 60},
  },
  // several galaxies falling together, different each time
  'Compact group': {group: 5, view: {yaw: 0.5, pitch: 0.6, dist: 70}},
};
