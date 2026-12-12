Galaxy Collision - Two million stars ride colliding galaxies, flung into tidal tails, bridges, rings and shells as they swing past each other and merge. Runs on WebGPU.

Each galaxy is a bulge and a dark matter halo (smooth Plummer spheres) carrying a disk of stars. The galaxies pull on each other and lose orbital energy to dynamical friction, so they fly apart after a close pass, fall back and merge. The stars are tracers: they feel every galaxy's gravity but don't pull on each other, which is the restricted approach Toomre & Toomre used in 1972 to show that tidal tails come from gravity alone. Spiral arms, bridges, rings and the shells around a merger remnant all emerge from that; none of them are drawn on purpose.

Drag to turn, scroll or pinch to zoom, double-click or double-tap to let the camera frame things again, space to pause. Pick an encounter, press **random encounter**, or open **Encounter** to set the companion's mass, how close they pass, and how each disk is tilted, in Toomre & Toomre's angles: _i_ is the tilt of a disk's spin from the orbit's (0° spins with it, 180° against it), and _ω_ is how far before pericenter the companion rises through the disk. The link in the address bar brings back exactly what you're looking at.

What's true and what isn't:

- Only the Antennae's tilts come from a published model (Karl et al. 2010). The other encounters are the kinds of passes that made the systems they're named after, not fits to them.
- Units are 3 kpc, 2×10¹¹ suns and 5.5 million years. The Antennae's galaxies pass about 10 kpc apart and merge 1.8 billion years later; Karl et al.'s pass 20 kpc apart and merge in under a billion, because their halos are far bigger.
- Chandrasekhar's dynamical friction formula treats each galaxy as a point, which overstates the drag between two big overlapping halos, so its strength (the **dynamical friction** setting) is calibrated: at 0.15, equal galaxies separate after the first pass and merge a billion or two years later.
- Because stars don't pull on each other, disks don't grow their own spiral arms or bars, and tails don't clump into new dwarf galaxies.

`node --test galaxyCollision/galaxies.test.js` checks the tilt angles, that an isolated disk's star energies hold to 1e-3 over 2.7 billion years at the time step used, that the Antennae merge, and that a prograde disk loses far more stars to its tails than a retrograde one (about 30% against 4%).
